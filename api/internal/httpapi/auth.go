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
	sessionCookie = "session"
	sessionTTL    = 30 * 24 * time.Hour

	loginCookie = "google_login"
	loginPath   = "/api/auth/google"
	loginTTL    = 10 * time.Minute
)

type userKey struct{}

func currentUser(r *http.Request) store.User { return r.Context().Value(userKey{}).(store.User) }

func (s *Server) requireUser(next http.Handler) http.Handler {
	return handle(func(w http.ResponseWriter, r *http.Request) error {
		user, err := s.sessionUser(r)
		if errors.Is(err, store.ErrNotFound) {
			return apiError{status: 401, Code: "unauthorized", Message: "Bạn cần đăng nhập."}
		} else if err != nil {
			return err
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey{}, user)))
		return nil
	})
}

// sessionUser trả về ErrNotFound khi chưa đăng nhập hoặc phiên đã hết hạn.
func (s *Server) sessionUser(r *http.Request) (store.User, error) {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return store.User{}, store.ErrNotFound
	}
	return s.store.UserBySession(r.Context(), hashToken(cookie.Value))
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request, userID string) error {
	token := rand.Text()
	if err := s.store.CreateSession(r.Context(), userID, hashToken(token), time.Now().Add(sessionTTL)); err != nil {
		return err
	}
	s.setCookie(w, sessionCookie, "/", token, sessionTTL)
	return nil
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
	if cookie, err := r.Cookie(sessionCookie); err == nil {
		if err := s.store.DeleteSession(r.Context(), hashToken(cookie.Value)); err != nil {
			return err
		}
	}
	s.setCookie(w, sessionCookie, "/", "", -time.Second)
	return noContent(w)
}
