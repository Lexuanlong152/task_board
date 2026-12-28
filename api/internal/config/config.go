// Package config đọc cấu hình từ biến môi trường; giá trị mặc định khớp docker-compose.yml.
package config

import (
	"cmp"
	"os"
	"strings"
)

type Config struct {
	Addr         string // địa chỉ API lắng nghe
	DatabaseURL  string
	AppURL       string // địa chỉ người dùng mở trên trình duyệt
	UploadDir    string
	SMTPAddr     string
	SMTPUser     string
	SMTPPassword string
	MailFrom     string
}

func Load() Config {
	return Config{
		Addr:         env("ADDR", "127.0.0.1:8090"),
		DatabaseURL:  env("DATABASE_URL", "postgres://taskboard:taskboard@127.0.0.1:5434/taskboard?sslmode=disable"),
		AppURL:       strings.TrimRight(env("APP_URL", "http://localhost:3000"), "/"),
		UploadDir:    env("UPLOAD_DIR", "uploads"),
		SMTPAddr:     env("SMTP_ADDR", "127.0.0.1:1026"),
		SMTPUser:     env("SMTP_USER", ""),
		SMTPPassword: env("SMTP_PASSWORD", ""),
		MailFrom:     env("MAIL_FROM", "no-reply@taskboard.local"),
	}
}

// SecureCookies bật cờ Secure khi ứng dụng chạy qua HTTPS.
func (c Config) SecureCookies() bool { return strings.HasPrefix(c.AppURL, "https://") }

func env(key, fallback string) string { return cmp.Or(os.Getenv(key), fallback) }
