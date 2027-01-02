package httpapi

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"taskboard/api/internal/fakegoogle"
)

func (e env) loginError(location, want string) {
	e.Helper()
	u, err := url.Parse(location)
	if err != nil || !strings.HasPrefix(location, appURL+"/login?") || u.Query().Get("error") != want {
		e.Fatalf("tới %s, want lỗi %s", location, want)
	}
}

func TestGoogleLogin(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@test.vn")
	again := e.signUp("A@Test.vn") // Google có thể trả về chữ hoa
	if a.id != again.id {
		t.Fatal("cùng tài khoản Google phải vào cùng một người dùng")
	}
	again.call("POST", "/auth/logout", nil, 204, nil)
	again.call("GET", "/me", nil, 401, nil)
	a.call("GET", "/me", nil, 200, nil)

	// Đường quay lại không bao giờ ra khỏi ứng dụng.
	for next, want := range map[string]string{
		"/invite?token=x&y=1": "/invite?token=x&y=1",
		"":                    "/",
		"https://evil.test":   "/",
		"//evil.test":         "//evil.test", // vẫn là đường dẫn trên app.test
		"@evil.test":          "/",
	} {
		if got := e.client().signIn("a@test.vn", next); got != appURL+want {
			t.Errorf("next=%q dẫn tới %s", next, got)
		}
	}
	for _, path := range []string{"/auth/register", "/auth/login", "/auth/forgot-password", "/auth/reset-password"} {
		e.client().call("POST", path, body{"email": "a@test.vn", "password": "mat-khau-dai"}, 404, nil)
	}
}

func TestGoogleLoginRejects(t *testing.T) {
	e := newEnv(t)
	start := func(c *client) string { return c.redirect(appURL + "/api/auth/google?next=/profile") }

	c := e.client()
	cancelled := c.redirect(c.redirect(start(c) + "&cancel=1"))
	e.loginError(cancelled, "login_cancelled")
	if !strings.Contains(cancelled, "next=%2Fprofile") {
		t.Fatal("hủy xong thử lại vẫn phải nhớ trang cần quay lại")
	}

	c = e.client()
	e.loginError(c.redirect(c.redirect(start(c)+"&email=chua-xac-minh@test.vn")), "email_unverified")

	// Kẻ tấn công gửi link callback của chính họ cho nạn nhân (login CSRF).
	attacker, victim := e.client(), e.client()
	callback := attacker.redirect(start(attacker) + "&email=attacker@test.vn")
	e.loginError(victim.redirect(callback), "login_expired")
	start(victim) // kể cả khi nạn nhân đang đăng nhập dở
	e.loginError(victim.redirect(callback), "login_expired")
	victim.call("GET", "/me", nil, 401, nil)

	// Mã bị lộ không dùng được trong lần đăng nhập khác, vì PKCE và nonce không khớp.
	stolen, _ := url.Parse(callback)
	mine, _ := url.Parse(start(victim))
	e.loginError(victim.redirect(appURL+"/api/auth/google/callback?state="+mine.Query().Get("state")+"&code="+stolen.Query().Get("code")), "login_failed")

	// Mỗi lần đăng nhập chỉ quay về được một lần.
	c = e.client()
	callback = c.redirect(start(c) + "&email=a@test.vn")
	if got := c.redirect(callback); got != appURL+"/profile" {
		t.Fatal(got)
	}
	e.loginError(c.redirect(callback), "login_expired")
}

func TestGoogleAccountLinking(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	old, err := e.store.CreateUser(ctx, "cu@test.vn", "Tên cũ")
	if err != nil {
		t.Fatal(err)
	}
	if c := e.signUp("cu@test.vn"); c.id != old.ID {
		t.Fatal("tài khoản có sẵn cùng email phải được nối, không tạo mới")
	}

	first, err := e.store.SignInWithGoogle(ctx, "sub-1", "x@test.vn", "X")
	if err != nil {
		t.Fatal(err)
	}
	renamed, err := e.store.SignInWithGoogle(ctx, "sub-1", "y@test.vn", "Tên khác")
	if err != nil || renamed.ID != first.ID || renamed.Email != "y@test.vn" || renamed.Name != "X" {
		t.Fatalf("đổi email bên Google phải giữ nguyên người dùng và tên đã chọn: %+v, %v", renamed, err)
	}
	if kept, err := e.store.SignInWithGoogle(ctx, "sub-1", "cu@test.vn", "X"); err != nil || kept.Email != "y@test.vn" {
		t.Fatalf("không được chiếm email của người khác: %+v, %v", kept, err)
	}
	// Email được cấp lại cho người khác: tài khoản Google mới không được vào tài khoản cũ.
	if got, err := e.store.SignInWithGoogle(ctx, "sub-2", "y@test.vn", "Kẻ lạ"); err == nil {
		t.Fatalf("vào nhầm tài khoản %+v", got)
	}
}

func TestUnlinkFakeGoogle(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	fake := e.signUp("toi@gmail.com")
	real, err := e.store.SignInWithGoogle(ctx, "1234567890", "that@gmail.com", "Thật")
	if err != nil {
		t.Fatal(err)
	}
	if err := e.store.UnlinkGoogle(ctx, fakegoogle.SubjectPrefix); err != nil {
		t.Fatal(err)
	}
	fake.call("GET", "/me", nil, 401, nil)
	if u, err := e.store.SignInWithGoogle(ctx, "999", "toi@gmail.com", "Tôi"); err != nil || u.ID != fake.id {
		t.Fatalf("Google thật phải vào lại đúng tài khoản cũ: %+v, %v", u, err)
	}
	if _, err := e.store.SignInWithGoogle(ctx, "888", "that@gmail.com", "Kẻ lạ"); err == nil {
		t.Fatalf("liên kết thật của %s không được bị gỡ", real.Email)
	}
}

func TestCookieFlags(t *testing.T) {
	e := newEnv(t)
	c := e.client()
	res, err := c.http.Get(e.url + "/api/auth/google")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	cookies := res.Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteLaxMode || cookies[0].Path != "/api/auth/google" {
		t.Fatalf("%+v", cookies)
	}
}
