package config

import "testing"

func TestGoogleConfig(t *testing.T) {
	t.Chdir(t.TempDir()) // không đọc .env thật của người đang chạy test
	set := func(app, id, secret string) (Config, error) {
		t.Setenv("APP_URL", app)
		t.Setenv("GOOGLE_CLIENT_ID", id)
		t.Setenv("GOOGLE_CLIENT_SECRET", secret)
		return Load()
	}
	if c, err := set("http://localhost:3000", "", ""); err != nil || !c.UsesFakeGoogle() {
		t.Errorf("trên máy, chưa cấu hình: %+v, %v", c, err)
	}
	if _, err := set("https://board.example", "", ""); err == nil {
		t.Error("khi deploy không được dùng Google giả")
	}
	if _, err := set("http://localhost:3000", "id", ""); err == nil {
		t.Error("thiếu secret phải báo lỗi")
	}
	if c, err := set("https://board.example", "id", "secret"); err != nil || c.UsesFakeGoogle() || c.GoogleIssuer != "https://accounts.google.com" {
		t.Errorf("đủ cấu hình: %+v, %v", c, err)
	}
}
