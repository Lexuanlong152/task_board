package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/config"
	"taskboard/api/internal/realtime"
	"taskboard/api/internal/store"
)

type liveConn struct {
	*testing.T
	ws *websocket.Conn
}

func (c *client) dial(base, board, origin string) (*websocket.Conn, int) {
	c.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Cookie gắn với địa chỉ của server đầu tiên, nên chép tay để thử được cả server thứ hai.
	header := http.Header{"Origin": {origin}}
	if access := c.cookie(accessCookie); access != "" {
		header.Set("Cookie", accessCookie+"="+access)
	}
	ws, res, err := websocket.Dial(ctx, base+"/api/boards/"+board+"/live", &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		if res == nil {
			c.Fatal(err)
		}
		return nil, res.StatusCode
	}
	c.Cleanup(func() { ws.CloseNow() })
	return ws, res.StatusCode
}

func (c *client) live(board string) liveConn {
	c.Helper()
	ws, status := c.dial(c.url, board, appURL)
	if ws == nil {
		c.Fatalf("không mở được kết nối: %d", status)
	}
	return liveConn{c.T, ws}
}

func (l liveConn) read(timeout time.Duration) (m liveMessage, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	err = wsjson.Read(ctx, l.ws, &m)
	return m, err
}

// viewers đợi tới khi danh sách người xem đúng như mong đợi.
func (l liveConn) viewers(want ...string) {
	l.Helper()
	slices.Sort(want)
	for {
		m, err := l.read(5 * time.Second)
		if err != nil {
			l.Fatalf("đợi người xem %v: %v", want, err)
		}
		if m.Type == "viewers" && slices.Equal(m.IDs, want) {
			return
		}
	}
}

func (l liveConn) changed(what string) {
	l.Helper()
	l.wait("changed", what)
}

func (l liveConn) wait(kind, what string) {
	l.Helper()
	for {
		m, err := l.read(5 * time.Second)
		if err != nil {
			l.Fatalf("%s: không nhận được tín hiệu: %v", what, err)
		}
		if m.Type == kind {
			return
		}
	}
}

func (l liveConn) closed(what string, code websocket.StatusCode) {
	l.Helper()
	for {
		if _, err := l.read(5 * time.Second); err != nil {
			if got := websocket.CloseStatus(err); got != code {
				l.Fatalf("%s: đóng với mã %d, cần %d (%v)", what, got, code, err)
			}
			return
		}
	}
}

func TestLiveAccess(t *testing.T) {
	e := newEnv(t)
	owner, stranger := e.signUp("o@t.vn"), e.signUp("s@t.vn")
	_, board := owner.newBoard()
	for name, tc := range map[string]struct {
		c      *client
		origin string
		want   int
	}{
		"chưa đăng nhập": {e.client(), appURL, 401},
		"ngoài nhóm":     {stranger, appURL, 404},
		"trang lạ":       {owner, "http://evil.test", 403},
	} {
		if ws, status := tc.c.dial(e.url, board, tc.origin); ws != nil || status != tc.want {
			t.Errorf("%s: %d, cần %d", name, status, tc.want)
		}
	}
	e.exec(`UPDATE sessions SET access_expires_at = now()`)
	if _, status := owner.dial(e.url, board, appURL); status != 401 {
		t.Errorf("token hết hạn: %d", status)
	}
	var left int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM board_viewers`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("kết nối bị từ chối vẫn được tính là đang xem: %d %v", left, err)
	}
}

func TestLiveChanges(t *testing.T) {
	e := newEnv(t)
	owner, viewer := e.signUp("o@t.vn"), e.signUp("v@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Viewer, viewer)
	_, otherBoard := owner.newBoard()
	other := owner.live(otherBoard)
	other.viewers(owner.id)
	l := viewer.live(board)
	l.viewers(viewer.id)

	column := owner.board(board).Columns[0].ID
	card := owner.newCard(column, "Thẻ")
	l.changed("tạo thẻ")
	var label store.Label
	owner.call("POST", "/boards/"+board+"/labels", body{"name": "Lỗi", "color": "red"}, 201, &label)
	l.changed("tạo nhãn")
	for _, step := range []struct {
		what, method, path string
		in                 body
		want               int
	}{
		{"sửa thẻ", "PATCH", "/cards/" + card.ID, body{"version": 1, "title": "Mới"}, 200},
		{"gắn nhãn", "PATCH", "/cards/" + card.ID, body{"version": 2, "labelIds": []string{label.ID}}, 200},
		{"chuyển thẻ", "POST", "/cards/" + card.ID + "/move", body{"columnId": owner.board(board).Columns[1].ID, "afterId": nil}, 200},
		{"lưu trữ thẻ", "POST", "/cards/" + card.ID + "/archive", nil, 204},
		{"đổi tên cột", "PATCH", "/columns/" + column, body{"name": "Khác"}, 204},
		{"xóa nhãn", "DELETE", "/labels/" + label.ID, nil, 204},
		{"đổi tên bảng", "PATCH", "/boards/" + board, body{"name": "Bảng khác"}, 204},
		{"đổi tên người", "PATCH", "/me", body{"name": "Tên khác"}, 200},
		{"đổi vai trò", "PATCH", "/workspaces/" + ws + "/members/" + viewer.id, body{"role": "member"}, 204},
	} {
		owner.call(step.method, step.path, step.in, step.want, nil)
		l.changed(step.what)
	}
	// Bảng ở nhóm khác chỉ được báo một lần, khi chủ của nó đổi tên.
	other.changed("tên người hiện ở mọi bảng của họ")
	if m, err := other.read(400 * time.Millisecond); err == nil {
		t.Fatalf("bảng khác nhận thừa tín hiệu: %+v", m)
	}
}

func TestLiveBurstIsCoalesced(t *testing.T) {
	e := newEnv(t)
	owner := e.signUp("o@t.vn")
	_, board := owner.newBoard()
	column := owner.board(board).Columns[0].ID
	l := owner.live(board)
	l.viewers(owner.id)
	for range 30 {
		owner.newCard(column, "Thẻ")
	}
	got := 0
	for {
		m, err := l.read(500 * time.Millisecond)
		if err != nil {
			break
		}
		if m.Type == "changed" {
			got++
		}
	}
	if got == 0 || got > 15 {
		t.Fatalf("30 thay đổi dồn dập sinh ra %d tín hiệu", got)
	}
}

func TestLiveViewers(t *testing.T) {
	e := newEnv(t)
	a, b := e.signUp("a@t.vn"), e.signUp("b@t.vn")
	ws, board := a.newBoard()
	e.add(ws, authz.Member, b)
	first := a.live(board)
	first.viewers(a.id)
	tab1, tab2 := b.live(board), b.live(board)
	first.viewers(a.id, b.id)
	tab1.viewers(a.id, b.id)
	tab1.ws.Close(websocket.StatusNormalClosure, "")
	tab2.viewers(a.id, b.id) // còn một tab thì vẫn đang xem
	tab2.ws.CloseNow()       // mất mạng đột ngột
	first.viewers(a.id)

	// Server chết đột ngột để lại dòng cũ: phải được dọn.
	e.exec(`INSERT INTO board_viewers (board_id, workspace_id, user_id, session_id, seen_at)
		SELECT b.id, b.workspace_id, s.user_id, s.id, now() - interval '2 minutes' FROM boards b, sessions s JOIN users u ON u.id = s.user_id WHERE u.email = 'b@t.vn'`)
	first.viewers(a.id, b.id)
	if err := e.store.SweepViewers(context.Background()); err != nil {
		t.Fatal(err)
	}
	first.viewers(a.id)
}

func TestLiveClosesWhenAccessEnds(t *testing.T) {
	e := newEnv(t)
	owner, member := e.signUp("o@t.vn"), e.signUp("m@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	mine, theirs := owner.live(board), member.live(board)
	mine.viewers(owner.id, member.id)

	owner.call("DELETE", "/workspaces/"+ws+"/members/"+member.id, nil, 204, nil)
	theirs.closed("bị xóa khỏi nhóm", websocket.StatusPolicyViolation)
	mine.viewers(owner.id)
	if _, status := member.dial(e.url, board, appURL); status != 404 {
		t.Fatalf("vào lại được: %d", status)
	}

	phone := e.signUp("o@t.vn")
	l := phone.live(board)
	l.viewers(owner.id)
	phone.call("POST", "/auth/logout", nil, 204, nil)
	l.closed("đăng xuất", websocket.StatusPolicyViolation)

	owner.call("DELETE", "/workspaces/"+ws, nil, 204, nil)
	mine.closed("xóa nhóm", websocket.StatusPolicyViolation)

	// Phiên hết hạn trong lúc vẫn mở bảng: lần báo sống kế tiếp phải bị từ chối.
	ws, board = owner.newBoard()
	id, err := e.store.AddViewer(context.Background(), board, ws, hashToken(owner.cookie(accessCookie)))
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := e.store.KeepViewer(context.Background(), id); !ok || err != nil {
		t.Fatal(ok, err)
	}
	e.exec(`UPDATE sessions SET expires_at = now()`)
	if ok, err := e.store.KeepViewer(context.Background(), id); ok || err != nil {
		t.Fatal(ok, err)
	}
	if _, err := e.store.AddViewer(context.Background(), board, ws, []byte("sai")); !errors.Is(err, store.ErrNotFound) {
		t.Fatal(err)
	}
}

func TestLiveAcrossServers(t *testing.T) {
	e := newEnv(t)
	owner := e.signUp("o@t.vn")
	_, board := owner.newBoard()

	hub := realtime.NewHub(e.store)
	handler, err := New(config.Config{AppURL: appURL}, e.store, hub, e.files).Handler()
	if err != nil {
		t.Fatal(err)
	}
	second := httptest.NewServer(handler)
	defer second.Close()
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); hub.Run(ctx) }()
	defer func() { stop(); <-done }()

	ws, status := owner.dial(second.URL, board, appURL)
	if ws == nil {
		t.Fatal(status)
	}
	l := liveConn{t, ws}
	l.viewers(owner.id)
	owner.newCard(owner.board(board).Columns[0].ID, "Từ server thứ nhất")
	l.changed("thay đổi từ server khác")

	// Đứt đường nghe: nối lại rồi phải bảo mọi người tải lại, vì tín hiệu lúc đứt đã mất.
	e.exec(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND query ILIKE 'LISTEN%'`)
	l.changed("đường nghe được nối lại")
	owner.newCard(owner.board(board).Columns[0].ID, "Sau khi nối lại")
	l.changed("thay đổi sau khi nối lại")

	stop()
	l.closed("server tắt", websocket.StatusGoingAway)
	<-done
	var left int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM board_viewers`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("server tắt êm vẫn để lại %d người xem: %v", left, err)
	}
}
