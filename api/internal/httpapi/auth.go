package httpapi

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"taskboard/api/internal/config"
	"taskboard/api/internal/store"
)

const (
	accessCookie  = "session"
	refreshCookie = "refresh"
	refreshPath   = "/api/auth" // chỉ gửi khi làm mới hoặc đăng xuất, nên ít bị lộ hơn access token

	loginCookie = "google_login"
	loginPath   = "/api/auth/google"
	loginTTL    = 10 * time.Minute
)

type userKey struct{}

func currentUser(r *http.Request) store.User { return r.Context().Value(userKey{}).(store.User) }

var (
	errUnauthorized = apiError{status: 401, Code: "unauthorized", Message: "Bạn cần đăng nhập."}
	// errSessionExpired báo cho giao diện biết nên gọi /auth/refresh rồi thử lại.
	errSessionExpired = apiError{status: 401, Code: "session_expired", Message: "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại."}
)

func (s *Server) requireUser(next http.Handler) http.Handler {
	return handle(func(w http.ResponseWriter, r *http.Request) error {
		user, err := s.sessionUser(r)
		if err != nil {
			return err
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey{}, user)))
		return nil
	})
}

// sessionUser trả về errUnauthorized khi không có cookie, errSessionExpired khi cookie không còn dùng được.
func (s *Server) sessionUser(r *http.Request) (store.User, error) {
	cookie, err := r.Cookie(accessCookie)
	if err != nil {
		return store.User{}, errUnauthorized
	}
	user, err := s.store.UserBySession(r.Context(), hashToken(cookie.Value))
	if errors.Is(err, store.ErrNotFound) {
		return user, errSessionExpired
	}
	return user, err
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

type tokenPair struct{ access, refresh string }

func newTokens() tokenPair { return tokenPair{rand.Text(), rand.Text()} }

func (t tokenPair) hashes() store.SessionTokens {
	return store.SessionTokens{Access: hashToken(t.access), Refresh: hashToken(t.refresh)}
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request, userID string) error {
	tokens := newTokens()
	if err := s.store.CreateSession(r.Context(), userID, tokens.hashes()); err != nil {
		return err
	}
	s.setTokens(w, tokens, store.SessionIdleTTL)
	return nil
}

// setTokens cho cookie access sống lâu hơn token trong đó, để server phân biệt được "hết hạn, hãy làm
// mới" với "chưa đăng nhập". Hạn thật của token nằm ở database.
func (s *Server) setTokens(w http.ResponseWriter, t tokenPair, ttl time.Duration) {
	s.setCookie(w, accessCookie, "/", t.access, ttl)
	s.setCookie(w, refreshCookie, refreshPath, t.refresh, ttl)
}

func (s *Server) refresh(w http.ResponseWriter, r *http.Request) error {
	cookie, err := r.Cookie(refreshCookie)
	if err == nil {
		tokens := newTokens()
		if err = s.store.RefreshSession(r.Context(), hashToken(cookie.Value), tokens.hashes()); err == nil {
			s.setTokens(w, tokens, store.SessionIdleTTL)
			return noContent(w)
		}
	}
	if !errors.Is(err, http.ErrNoCookie) && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	s.setTokens(w, tokenPair{}, -time.Second)
	return errUnauthorized
}

// setCookie với ttl âm sẽ xóa cookie.
func (s *Server) setCookie(w http.ResponseWriter, name, path, value string, ttl time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: path, MaxAge: int(ttl.Seconds()),
		HttpOnly: true, Secure: s.cfg.SecureCookies(), SameSite: http.SameSiteLaxMode,
	})
}

func normalizeEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

func (c checks) email(value string) {
	addr, err := mail.ParseAddress(value)
	if err != nil || addr.Address != value || len(value) > 254 {
		c["email"] = "Nhập một địa chỉ email hợp lệ."
	}
}

// google giữ thông tin OpenID Connect của Google, chỉ tải ở lần đăng nhập đầu tiên để API vẫn
// khởi động được khi mạng ra ngoài đang lỗi.
type google struct {
	cfg      config.Config
	mu       sync.Mutex
	provider *oidc.Provider
}

func (g *google) client() (*oauth2.Config, *oidc.IDTokenVerifier, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.provider == nil {
		// Context này còn được dùng để tải khóa ký về sau, nên không gắn với một yêu cầu cụ thể.
		provider, err := oidc.NewProvider(oidc.ClientContext(context.Background(), googleHTTP), g.cfg.GoogleIssuer)
		if err != nil {
			return nil, nil, err
		}
		g.provider = provider
	}
	return &oauth2.Config{
		ClientID: g.cfg.GoogleClientID, ClientSecret: g.cfg.GoogleClientSecret, Endpoint: g.provider.Endpoint(),
		RedirectURL: g.cfg.AppURL + loginPath + "/callback", Scopes: []string{oidc.ScopeOpenID, "email", "profile"},
	}, g.provider.Verifier(&oidc.Config{ClientID: g.cfg.GoogleClientID}), nil
}

var googleHTTP = &http.Client{Timeout: 10 * time.Second}

// loginAttempt nằm trong cookie của trình duyệt đã bấm đăng nhập. State khớp cookie chứng minh
// lần quay về từ Google thuộc đúng trình duyệt này; verifier (PKCE) và nonce buộc mã và
// ID token chỉ dùng được cho lần đăng nhập này.
type loginAttempt struct{ State, Verifier, Nonce, Next string }

func (s *Server) googleLogin(w http.ResponseWriter, r *http.Request) {
	next := r.URL.Query().Get("next")
	client, _, err := s.google.client()
	if err != nil {
		slog.Error("google discovery", "error", err)
		s.backToLogin(w, r, "google_unavailable", next)
		return
	}
	if len(next) > 1000 {
		next = ""
	}
	attempt := loginAttempt{State: rand.Text(), Verifier: oauth2.GenerateVerifier(), Nonce: rand.Text(), Next: next}
	raw, err := json.Marshal(attempt)
	if err != nil {
		s.backToLogin(w, r, "login_failed", next)
		return
	}
	s.setCookie(w, loginCookie, loginPath, base64.RawURLEncoding.EncodeToString(raw), loginTTL)

	options := []oauth2.AuthCodeOption{oauth2.S256ChallengeOption(attempt.Verifier), oidc.Nonce(attempt.Nonce), oauth2.SetAuthURLParam("prompt", "select_account")}
	if hint := r.URL.Query().Get("hint"); hint != "" {
		options = append(options, oauth2.SetAuthURLParam("login_hint", hint))
	}
	http.Redirect(w, r, client.AuthCodeURL(attempt.State, options...), http.StatusFound)
}

// googleCallback là trang trình duyệt tự mở, nên mọi lỗi đều đưa về trang đăng nhập thay vì JSON.
func (s *Server) googleCallback(w http.ResponseWriter, r *http.Request) {
	var attempt loginAttempt
	if cookie, err := r.Cookie(loginCookie); err == nil {
		if raw, err := base64.RawURLEncoding.DecodeString(cookie.Value); err == nil {
			_ = json.Unmarshal(raw, &attempt)
		}
	}
	s.setCookie(w, loginCookie, loginPath, "", -time.Second)

	user, err := s.finishGoogleLogin(r, attempt)
	if err == nil {
		err = s.startSession(w, r, user.ID)
	}
	if err != nil {
		code := "login_failed"
		var known loginError
		switch {
		case errors.As(err, &known):
			code = string(known)
		case errors.Is(err, store.ErrEmailTaken):
			code = "email_taken"
		default:
			slog.Error("google login", "error", err)
		}
		s.backToLogin(w, r, code, attempt.Next)
		return
	}
	http.Redirect(w, r, s.appPath(attempt.Next), http.StatusFound)
}

// loginError là mã lỗi mà trang đăng nhập biết cách giải thích.
type loginError string

func (e loginError) Error() string { return string(e) }

func (s *Server) finishGoogleLogin(r *http.Request, attempt loginAttempt) (store.User, error) {
	q := r.URL.Query()
	if attempt.State == "" || subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(attempt.State)) != 1 {
		return store.User{}, loginError("login_expired")
	}
	if reason := q.Get("error"); reason == "access_denied" {
		return store.User{}, loginError("login_cancelled")
	} else if reason != "" {
		return store.User{}, fmt.Errorf("google trả về lỗi %q", reason)
	}

	client, verifier, err := s.google.client()
	if err != nil {
		return store.User{}, err
	}
	ctx := oidc.ClientContext(r.Context(), googleHTTP)
	token, err := client.Exchange(ctx, q.Get("code"), oauth2.VerifierOption(attempt.Verifier))
	if err != nil {
		return store.User{}, fmt.Errorf("exchange code: %w", err)
	}
	raw, _ := token.Extra("id_token").(string)
	idToken, err := verifier.Verify(ctx, raw)
	if err != nil {
		return store.User{}, fmt.Errorf("verify id token: %w", err)
	}
	if subtle.ConstantTimeCompare([]byte(idToken.Nonce), []byte(attempt.Nonce)) != 1 {
		return store.User{}, errors.New("nonce không khớp")
	}
	var claims struct {
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
		Name     string `json:"name"`
	}
	if err := idToken.Claims(&claims); err != nil {
		return store.User{}, err
	}
	// Email quyết định ai nhận được lời mời, nên chỉ tin email mà Google đã xác minh.
	if !claims.Verified || claims.Email == "" {
		return store.User{}, loginError("email_unverified")
	}
	email := normalizeEmail(claims.Email)
	name := []rune(strings.TrimSpace(cmp.Or(claims.Name, strings.Split(email, "@")[0])))
	return s.store.SignInWithGoogle(r.Context(), idToken.Subject, email, string(name[:min(len(name), 80)]))
}

// appPath ghép với AppURL nên kết quả luôn nằm trong ứng dụng, dù next có là gì.
func (s *Server) appPath(next string) string {
	if !strings.HasPrefix(next, "/") {
		next = "/"
	}
	return s.cfg.AppURL + next
}

func (s *Server) backToLogin(w http.ResponseWriter, r *http.Request, code, next string) {
	q := url.Values{"error": {code}}
	if next != "" {
		q.Set("next", next)
	}
	http.Redirect(w, r, s.cfg.AppURL+"/login?"+q.Encode(), http.StatusFound)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) error {
	var tokens store.SessionTokens
	if cookie, err := r.Cookie(accessCookie); err == nil {
		tokens.Access = hashToken(cookie.Value)
	}
	if cookie, err := r.Cookie(refreshCookie); err == nil {
		tokens.Refresh = hashToken(cookie.Value)
	}
	if err := s.store.DeleteSession(r.Context(), tokens); err != nil {
		return err
	}
	s.setTokens(w, tokenPair{}, -time.Second)
	return noContent(w)
}
