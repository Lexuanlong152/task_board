package httpapi

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"

	"taskboard/api/internal/store"
)

const (
	sessionCookie = "session"
	sessionTTL    = 30 * 24 * time.Hour
	resetTTL      = time.Hour
)

type userKey struct{}

func currentUser(r *http.Request) store.User { return r.Context().Value(userKey{}).(store.User) }

func (s *Server) requireUser(next http.Handler) http.Handler {
	return handle(func(w http.ResponseWriter, r *http.Request) error {
		unauthorized := apiError{status: 401, Code: "unauthorized", Message: "Bạn cần đăng nhập."}
		cookie, err := r.Cookie(sessionCookie)
		if err != nil {
			return unauthorized
		}
		user, err := s.store.UserBySession(r.Context(), hashToken(cookie.Value))
		if errors.Is(err, store.ErrNotFound) {
			return unauthorized
		} else if err != nil {
			return err
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), userKey{}, user)))
		return nil
	})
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
	s.setCookie(w, token, int(sessionTTL.Seconds()))
	return nil
}

func (s *Server) setCookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: value, Path: "/", MaxAge: maxAge,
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

// bcrypt chỉ dùng 72 byte đầu nên mật khẩu dài hơn bị từ chối thay vì bị cắt ngầm.
func (c checks) password(value string) {
	c.length("password", value, 8, 72, "Mật khẩu cần có ít nhất 8 ký tự.")
	if len(value) > 72 {
		c["password"] = "Mật khẩu quá dài, tối đa 72 byte."
	}
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[struct{ Name, Email, Password string }](w, r)
	if err != nil {
		return err
	}
	in.Name, in.Email = strings.TrimSpace(in.Name), normalizeEmail(in.Email)
	c := checks{}
	c.length("name", in.Name, 1, 80, "Nhập tên của bạn, tối đa 80 ký tự.")
	c.email(in.Email)
	c.password(in.Password)
	if err := c.err(); err != nil {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	user, err := s.store.CreateUser(r.Context(), in.Email, in.Name, string(hash))
	if err != nil {
		return err
	}
	if err := s.startSession(w, r, user.ID); err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, newUserDTO(user))
}

// dummyHash giữ thời gian phản hồi như nhau dù email có tồn tại hay không.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("không ai dùng mật khẩu này"), bcrypt.DefaultCost)

func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[struct{ Email, Password string }](w, r)
	if err != nil {
		return err
	}
	in.Email = normalizeEmail(in.Email)
	if !s.logins.allow(in.Email) {
		return apiError{status: 429, Code: "rate_limited", Message: "Bạn đã thử quá nhiều lần. Hãy đợi 15 phút hoặc đặt lại mật khẩu."}
	}

	hash := string(dummyHash)
	user, err := s.store.UserByEmail(r.Context(), in.Email)
	found := err == nil
	if found {
		if hash, err = s.store.PasswordHash(r.Context(), user.ID); err != nil {
			return err
		}
	} else if !errors.Is(err, store.ErrNotFound) {
		return err
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil || !found {
		return apiError{status: 401, Code: "bad_credentials", Message: "Email hoặc mật khẩu không đúng."}
	}
	s.logins.reset(in.Email)
	if err := s.startSession(w, r, user.ID); err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, newUserDTO(user))
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) error {
	if cookie, err := r.Cookie(sessionCookie); err == nil {
		if err := s.store.DeleteSession(r.Context(), hashToken(cookie.Value)); err != nil {
			return err
		}
	}
	s.setCookie(w, "", -1)
	return noContent(w)
}

// forgotPassword luôn trả về cùng một kết quả để không lộ email nào đã đăng ký.
func (s *Server) forgotPassword(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[struct{ Email string }](w, r)
	if err != nil {
		return err
	}
	email := normalizeEmail(in.Email)
	c := checks{}
	c.email(email)
	if err := c.err(); err != nil {
		return err
	}
	if s.resets.allow(email) {
		// Chạy nền để thời gian phản hồi cũng không tiết lộ gì.
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if err := s.sendReset(ctx, email); err != nil {
				slog.Error("send password reset", "error", err)
			}
		}()
	}
	return noContent(w)
}

func (s *Server) sendReset(ctx context.Context, email string) error {
	user, err := s.store.UserByEmail(ctx, email)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	token := rand.Text()
	if err := s.store.CreatePasswordReset(ctx, user.ID, hashToken(token), time.Now().Add(resetTTL)); err != nil {
		return err
	}
	return s.mail.Send(user.Email, "Đặt lại mật khẩu Task Board", fmt.Sprintf(
		"Chào %s,\n\nMở link sau để đặt mật khẩu mới. Link có hiệu lực trong 1 giờ và chỉ dùng được một lần:\n\n%s/reset-password?token=%s\n\nNếu bạn không yêu cầu việc này, hãy bỏ qua email. Mật khẩu hiện tại vẫn giữ nguyên.\n",
		user.Name, s.cfg.AppURL, token))
}

func (s *Server) resetPassword(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[struct{ Token, Password string }](w, r)
	if err != nil {
		return err
	}
	c := checks{}
	c.password(in.Password)
	if err := c.err(); err != nil {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	if err := s.store.ResetPassword(r.Context(), hashToken(in.Token), string(hash)); err != nil {
		return err
	}
	return noContent(w)
}
