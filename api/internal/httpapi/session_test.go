package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"sync"
	"testing"

	"taskboard/api/internal/store"
)

// cookie đọc giá trị trình duyệt đang giữ; refresh chỉ thấy được từ đường dẫn /api/auth.
func (c *client) cookie(name string) string {
	c.Helper()
	u, _ := url.Parse(c.url + refreshPath + "/x")
	for _, k := range c.http.Jar.Cookies(u) {
		if k.Name == name {
			return k.Value
		}
	}
	return ""
}

func (c *client) setRefresh(value string) {
	u, _ := url.Parse(c.url)
	c.http.Jar.SetCookies(u, []*http.Cookie{{Name: refreshCookie, Value: value, Path: refreshPath}})
}

func (c *client) wantCode(method, path, code string) {
	c.Helper()
	var out struct{ Error struct{ Code string } }
	c.call(method, path, nil, 401, &out)
	if out.Error.Code != code {
		c.Fatalf("%s %s: mã %q, cần %q", method, path, out.Error.Code, code)
	}
}

func TestRefresh(t *testing.T) {
	e := newEnv(t)
	c := e.signUp("a@test.vn")
	e.client().wantCode("GET", "/me", "unauthorized")
	e.client().wantCode("POST", "/auth/refresh", "unauthorized")

	oldAccess, oldRefresh := c.cookie(accessCookie), c.cookie(refreshCookie)
	e.exec(`UPDATE sessions SET access_expires_at = now()`)
	c.wantCode("GET", "/me", "session_expired")
	c.call("POST", "/auth/refresh", nil, 204, nil)
	c.call("GET", "/me", nil, 200, nil)
	if c.cookie(accessCookie) == oldAccess || c.cookie(refreshCookie) == oldRefresh {
		t.Fatal("cả hai token phải được đổi")
	}
	if _, err := e.store.UserBySession(context.Background(), hashToken(oldAccess)); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("access token cũ vẫn dùng được: %v", err)
	}

	// Câu trả lời bị rớt trên mạng: gửi lại token vừa dùng trong một phút vẫn được.
	c.setRefresh(oldRefresh)
	c.call("POST", "/auth/refresh", nil, 204, nil)
	c.call("GET", "/me", nil, 200, nil)

	// Sau đó thì là token bị đánh cắp: khóa phiên của cả hai bên, không ảnh hưởng máy khác.
	phone := e.signUp("a@test.vn")
	thief := e.client()
	thief.setRefresh(oldRefresh)
	e.exec(`UPDATE sessions SET refreshed_at = now() - interval '2 minutes' WHERE refreshed_at IS NOT NULL`)
	thief.wantCode("POST", "/auth/refresh", "unauthorized")
	c.wantCode("GET", "/me", "session_expired")
	c.wantCode("POST", "/auth/refresh", "unauthorized")
	c.wantCode("GET", "/me", "unauthorized") // cookie đã bị xóa
	phone.call("GET", "/me", nil, 200, nil)
}

func TestSessionLifetime(t *testing.T) {
	e := newEnv(t)
	c := e.signUp("a@test.vn")
	left := func(want string) {
		t.Helper()
		var ok bool
		if err := e.pool.QueryRow(context.Background(), `SELECT abs(extract(epoch FROM expires_at - now() - $1::text::interval)) < 60 FROM sessions`, want).Scan(&ok); err != nil || !ok {
			t.Fatalf("phiên phải còn %s: %v", want, err)
		}
	}
	left("7 days")
	e.exec(`UPDATE sessions SET expires_at = now() + interval '1 hour', created_at = now() - interval '6 days'`)
	c.call("POST", "/auth/refresh", nil, 204, nil)
	left("7 days") // còn dùng thì được gia hạn
	e.exec(`UPDATE sessions SET created_at = now() - interval '29 days'`)
	c.call("POST", "/auth/refresh", nil, 204, nil)
	left("1 day") // nhưng không quá 30 ngày kể từ lúc đăng nhập
	e.exec(`UPDATE sessions SET expires_at = now()`)
	c.wantCode("POST", "/auth/refresh", "unauthorized")
}

func TestLogoutAfterExpiry(t *testing.T) {
	e := newEnv(t)
	c := e.signUp("a@test.vn")
	refresh := c.cookie(refreshCookie)
	e.exec(`UPDATE sessions SET access_hash = '\x00'`)
	c.call("POST", "/auth/logout", nil, 204, nil)
	c.setRefresh(refresh)
	c.wantCode("POST", "/auth/refresh", "unauthorized")
}

func TestConcurrentRefresh(t *testing.T) {
	e := newEnv(t)
	c := e.signUp("a@test.vn")
	old := hashToken(c.cookie(refreshCookie))
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			if err := e.store.RefreshSession(context.Background(), old, newTokens().hashes()); err != nil {
				t.Errorf("hai tab cùng làm mới không được làm mất phiên: %v", err)
			}
		})
	}
	wg.Wait()
}

// Người đang đăng nhập mở link mời lúc access token hết hạn: phải làm mới, không bị coi là khách.
func TestInviteLookupWithExpiredSession(t *testing.T) {
	e := newEnv(t)
	owner, guest := e.signUp("o@t.vn"), e.signUp("g@t.vn")
	ws, _ := owner.newBoard()
	token := owner.inviteLink(ws, "viewer")
	e.exec(`UPDATE sessions SET access_expires_at = now()`)
	guest.call("POST", "/invites/lookup", body{"token": token}, 401, nil)
	guest.call("POST", "/auth/refresh", nil, 204, nil)
	var info struct{ SignedInAs *string }
	guest.call("POST", "/invites/lookup", body{"token": token}, 200, &info)
	if info.SignedInAs == nil || *info.SignedInAs != "g@t.vn" {
		t.Fatalf("%+v", info)
	}
}

func TestSessionCookieFlags(t *testing.T) {
	e := newEnv(t)
	c := e.signUp("a@test.vn")
	res, err := c.http.Post(e.url+"/api/auth/refresh", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	paths := map[string]string{}
	for _, k := range res.Cookies() {
		if !k.HttpOnly || k.SameSite != http.SameSiteLaxMode {
			t.Errorf("%+v", k)
		}
		paths[k.Name] = k.Path
	}
	if len(paths) != 2 || paths[accessCookie] != "/" || paths[refreshCookie] != refreshPath {
		t.Fatalf("%v", paths)
	}
}
