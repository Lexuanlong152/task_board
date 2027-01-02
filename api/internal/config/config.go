// Package config đọc cấu hình từ biến môi trường và tệp .env; giá trị mặc định khớp docker-compose.yml.
package config

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"time"
	_ "time/tzdata" // máy chạy có thể không cài sẵn dữ liệu múi giờ

	"github.com/joho/godotenv"
)

// FakeGoogleIssuer là địa chỉ của cmd/fakegoogle, chỉ nghe trên máy này.
const FakeGoogleIssuer = "http://127.0.0.1:8091"

type Config struct {
	Addr         string // địa chỉ API lắng nghe
	DatabaseURL  string
	AppURL       string // địa chỉ người dùng mở trên trình duyệt
	UploadDir    string
	SMTPAddr     string
	SMTPUser     string
	SMTPPassword string
	MailFrom     string
	Location     *time.Location // múi giờ để tính ngày của hạn chót

	GoogleIssuer       string
	GoogleClientID     string
	GoogleClientSecret string
}

// Load ưu tiên biến môi trường có sẵn hơn tệp .env.
func Load() (Config, error) {
	if err := godotenv.Load(); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return Config{}, err
	}
	c := Config{
		Addr:         env("ADDR", "127.0.0.1:8090"),
		DatabaseURL:  env("DATABASE_URL", "postgres://taskboard:taskboard@127.0.0.1:5434/taskboard?sslmode=disable"),
		AppURL:       strings.TrimRight(env("APP_URL", "http://localhost:3000"), "/"),
		UploadDir:    env("UPLOAD_DIR", "uploads"),
		SMTPAddr:     env("SMTP_ADDR", "127.0.0.1:1026"),
		SMTPUser:     env("SMTP_USER", ""),
		SMTPPassword: env("SMTP_PASSWORD", ""),
		MailFrom:     env("MAIL_FROM", "no-reply@taskboard.local"),

		GoogleIssuer:       "https://accounts.google.com",
		GoogleClientID:     env("GOOGLE_CLIENT_ID", ""),
		GoogleClientSecret: env("GOOGLE_CLIENT_SECRET", ""),
	}
	zone, err := time.LoadLocation(env("TIMEZONE", "Asia/Ho_Chi_Minh"))
	if err != nil {
		return Config{}, fmt.Errorf("TIMEZONE: %w", err)
	}
	c.Location = zone
	if c.GoogleClientID == "" {
		if c.SecureCookies() {
			return Config{}, errors.New("thiếu GOOGLE_CLIENT_ID: không được dùng Google giả khi APP_URL là https")
		}
		c.GoogleIssuer, c.GoogleClientID, c.GoogleClientSecret = FakeGoogleIssuer, "dev", "dev"
	} else if c.GoogleClientSecret == "" {
		return Config{}, errors.New("thiếu GOOGLE_CLIENT_SECRET")
	}
	return c, nil
}

func (c Config) UsesFakeGoogle() bool { return c.GoogleIssuer == FakeGoogleIssuer }

// SecureCookies bật cờ Secure khi ứng dụng chạy qua HTTPS.
func (c Config) SecureCookies() bool { return strings.HasPrefix(c.AppURL, "https://") }

func env(key, fallback string) string { return cmp.Or(os.Getenv(key), fallback) }
