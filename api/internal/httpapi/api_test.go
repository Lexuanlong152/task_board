package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/config"
	"taskboard/api/internal/database"
	"taskboard/api/internal/fakegoogle"
	"taskboard/api/internal/files"
	"taskboard/api/internal/mail"
	"taskboard/api/internal/realtime"
	"taskboard/api/internal/store"
)

const appURL = "http://app.test"

type sentMail struct{ to, body string }

type fakeMail chan sentMail

func (f fakeMail) Send(m mail.Message) error {
	switch {
	case strings.HasPrefix(m.To, "hong@"):
		return errors.New("mất mạng")
	case strings.HasPrefix(m.To, "khongco@"):
		return &textproto.Error{Code: 550, Msg: "no such user"}
	}
	f <- sentMail{m.To, m.Body}
	return nil
}

type env struct {
	*testing.T
	url   string
	store *store.Store
	pool  *pgxpool.Pool
	mail  fakeMail
	files files.Files
}

// deliver chạy worker tới khi hết thư đến lượt.
func (e env) deliver() {
	e.Helper()
	w := mail.Worker{Store: e.store, Sender: e.mail}
	for {
		worked, err := w.SendNext(context.Background())
		if err != nil {
			e.Fatal(err)
		}
		if !worked {
			return
		}
	}
}

// nextMail gửi các thư đang chờ và trả về thư đầu tiên.
func (e env) nextMail() sentMail {
	e.Helper()
	e.deliver()
	select {
	case m := <-e.mail:
		return m
	default:
		e.Fatal("không có thư nào được gửi")
		return sentMail{}
	}
}

// newEnv chạy API thật trên một database riêng, tạo mới và xóa sau mỗi test.
func newEnv(t *testing.T) env {
	t.Helper()
	base := os.Getenv("TEST_DATABASE_URL")
	if base == "" {
		t.Skip("đặt TEST_DATABASE_URL để chạy test tích hợp")
	}
	t.Parallel()
	ctx := context.Background()
	admin := func(sql string) {
		t.Helper()
		conn, err := pgx.Connect(ctx, base)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close(ctx)
		if _, err := conn.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	name := "test_" + strings.ReplaceAll(uuid.NewString(), "-", "") // đồng hồ Windows quá thô để đặt tên theo thời gian
	admin("CREATE DATABASE " + name)
	t.Cleanup(func() { admin("DROP DATABASE " + name) }) // chạy sau cùng, kể cả khi phần chuẩn bị bên dưới hỏng
	address, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	address.Path = "/" + name
	query := address.Query()
	query.Set("pool_max_conns", "3") // các test chạy song song, để mặc định theo số nhân CPU thì PostgreSQL hết chỗ
	address.RawQuery = query.Encode()
	pool, err := database.Open(ctx, address.String())
	if err != nil {
		t.Fatal(err)
	}
	var idp *fakegoogle.Server
	google := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { idp.Handler().ServeHTTP(w, r) }))
	if idp, err = fakegoogle.New(google.URL); err != nil {
		t.Fatal(err)
	}
	st, sender := store.New(pool), make(fakeMail, 10)
	hub := realtime.NewHub(st)
	uploads := files.Files{Dir: filepath.Join(t.TempDir(), "attachments"), Store: st}
	handler, err := New(config.Config{AppURL: appURL, UploadDir: t.TempDir(), GoogleIssuer: google.URL, GoogleClientID: "id", GoogleClientSecret: "secret"}, st, hub, uploads).Handler()
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler)
	background, stop := context.WithCancel(ctx)
	var running sync.WaitGroup
	running.Go(func() { hub.Run(background) })
	t.Cleanup(func() {
		stop()
		running.Wait()
		srv.Close()
		google.Close()
		pool.Close()
	})
	return env{t, srv.URL, st, pool, sender, uploads}
}

type client struct {
	env
	http *http.Client
	id   string
}

func (e env) client() *client {
	jar, _ := cookiejar.New(nil)
	// Không tự đi theo chuyển hướng, để test nhìn thấy từng bước của luồng đăng nhập.
	return &client{env: e, http: &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// redirect mở một địa chỉ và trả về nơi nó chuyển tới; địa chỉ của ứng dụng được đổi sang API đang test.
func (c *client) redirect(address string) string {
	c.Helper()
	res, err := c.http.Get(strings.Replace(address, appURL, c.url, 1))
	if err != nil {
		c.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusFound {
		c.Fatalf("GET %s = %d, want 302", address, res.StatusCode)
	}
	return res.Header.Get("Location")
}

// signIn đi hết luồng đăng nhập và trả về trang cuối cùng.
func (c *client) signIn(email, next string) string {
	c.Helper()
	authorize := c.redirect(appURL + "/api/auth/google?next=" + url.QueryEscape(next))
	return c.redirect(c.redirect(authorize + "&email=" + url.QueryEscape(email) + "&name=" + url.QueryEscape(email)))
}

func (e env) signUp(email string) *client {
	e.Helper()
	c := e.client()
	if got := c.signIn(email, ""); got != appURL+"/" {
		e.Fatalf("đăng nhập %s dẫn tới %s", email, got)
	}
	var user struct{ ID string }
	c.call("GET", "/me", nil, 200, &user)
	c.id = user.ID
	return c
}

type body map[string]any

func (c *client) call(method, path string, in any, want int, out any) {
	c.Helper()
	raw, _ := json.Marshal(in)
	c.raw(method, path, raw, nil, want, out)
}

func (c *client) raw(method, path string, raw []byte, headers map[string]string, want int, out any) {
	c.Helper()
	req, _ := http.NewRequest(method, c.url+"/api"+path, bytes.NewReader(raw))
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.Fatal(err)
	}
	defer res.Body.Close()
	got, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		c.Fatalf("%s %s = %d, want %d: %s", method, path, res.StatusCode, want, got)
	}
	if out != nil {
		if err := json.Unmarshal(got, out); err != nil {
			c.Fatalf("%s %s: %v: %s", method, path, err, got)
		}
	}
}

type boardView struct {
	Role    string
	Columns []store.BoardColumn
	Cards   []store.Card
	Labels  []store.Label
}

func (c *client) board(id string) (v boardView) {
	c.Helper()
	c.call("GET", "/boards/"+id, nil, 200, &v)
	return v
}

func (v boardView) titles(columnID string) (out []string) {
	for _, card := range v.Cards {
		if card.ColumnID == columnID {
			out = append(out, card.Title)
		}
	}
	return out
}

func (c *client) newBoard() (workspaceID, boardID string) {
	c.Helper()
	var ws, b struct{ ID string }
	c.call("POST", "/workspaces", body{"name": "Nhóm"}, 201, &ws)
	c.call("POST", "/workspaces/"+ws.ID+"/boards", body{"name": "Bảng"}, 201, &b)
	return ws.ID, b.ID
}

func (c *client) newCard(columnID, title string) (card store.Card) {
	c.Helper()
	c.call("POST", "/columns/"+columnID+"/cards", body{"title": title}, 201, &card)
	return card
}

func (e env) equal(got, want []string) {
	e.Helper()
	if !slices.Equal(got, want) {
		e.Fatalf("got %v, want %v", got, want)
	}
}

func TestProfile(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@test.vn")
	var me struct {
		Name      string
		AvatarURL *string
	}
	a.call("PATCH", "/me", body{"name": "  Tên mới "}, 200, &me)
	if me.Name != "Tên mới" {
		t.Fatalf("name = %q", me.Name)
	}

	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 400, 300))); err != nil {
		t.Fatal(err)
	}
	a.raw("PUT", "/me/avatar", picture.Bytes(), nil, 200, &me)
	first := strings.TrimPrefix(*me.AvatarURL, "/api")
	a.call("GET", first, nil, 200, nil)
	e.client().call("GET", first, nil, 401, nil)

	a.raw("PUT", "/me/avatar", []byte("<svg onload=alert(1)>"), nil, 415, nil)
	a.raw("PUT", "/me/avatar", make([]byte, maxAvatarBytes+1), nil, 413, nil)
	a.raw("PUT", "/me/avatar", picture.Bytes(), nil, 200, &me)
	a.call("GET", first, nil, 404, nil) // ảnh cũ đã được dọn
	a.call("DELETE", "/me/avatar", nil, 200, &me)
	if me.AvatarURL != nil {
		t.Fatal("ảnh chưa được gỡ")
	}
}

func TestPermissions(t *testing.T) {
	e := newEnv(t)
	owner, admin, member, viewer, stranger := e.signUp("o@t.vn"), e.signUp("a@t.vn"), e.signUp("m@t.vn"), e.signUp("v@t.vn"), e.signUp("s@t.vn")
	ws, board := owner.newBoard()
	for c, role := range map[*client]authz.Role{admin: authz.Admin, member: authz.Member, viewer: authz.Viewer} {
		if err := e.store.AddMember(context.Background(), ws, c.id, role); err != nil {
			t.Fatal(err)
		}
	}
	column := owner.board(board).Columns[0].ID
	card := owner.newCard(column, "Thẻ")
	var label store.Label
	owner.call("POST", "/boards/"+board+"/labels", body{"name": "Lỗi", "color": "red"}, 201, &label)

	writes := []struct {
		method, path string
		in           body
	}{
		{"POST", "/columns/" + column + "/cards", body{"title": "x"}},
		{"PATCH", "/cards/" + card.ID, body{"version": 1, "title": "x"}},
		{"POST", "/cards/" + card.ID + "/move", body{"columnId": column}},
		{"POST", "/cards/" + card.ID + "/archive", nil},
		{"POST", "/cards/" + card.ID + "/restore", nil},
		{"POST", "/boards/" + board + "/columns", body{"name": "x"}},
		{"PATCH", "/columns/" + column, body{"name": "x"}},
		{"POST", "/columns/" + column + "/move", body{}},
		{"POST", "/boards/" + board + "/labels", body{"name": "x", "color": "red"}},
		{"PATCH", "/labels/" + label.ID, body{"name": "x", "color": "red"}},
		{"DELETE", "/labels/" + label.ID, nil},
	}
	manage := []struct {
		method, path string
		in           body
	}{
		{"POST", "/workspaces/" + ws + "/boards", body{"name": "x"}},
		{"PATCH", "/boards/" + board, body{"name": "x"}},
	}
	for _, w := range writes {
		viewer.call(w.method, w.path, w.in, 403, nil)
		stranger.call(w.method, w.path, w.in, 404, nil)
		e.client().call(w.method, w.path, w.in, 401, nil)
	}
	for _, w := range manage {
		viewer.call(w.method, w.path, w.in, 403, nil)
		member.call(w.method, w.path, w.in, 403, nil)
		stranger.call(w.method, w.path, w.in, 404, nil)
		admin.call(w.method, w.path, w.in, map[string]int{"POST": 201, "PATCH": 204}[w.method], nil)
	}
	// Chủ nhóm và quản trị viên quản lý nhãn; thành viên chỉ gắn nhãn có sẵn vào thẻ.
	member.call("POST", "/boards/"+board+"/labels", body{"name": "x", "color": "red"}, 403, nil)
	member.call("PATCH", "/labels/"+label.ID, body{"name": "x", "color": "red"}, 403, nil)
	member.call("DELETE", "/labels/"+label.ID, nil, 403, nil)
	var byAdmin store.Label
	admin.call("POST", "/boards/"+board+"/labels", body{"name": "Của quản trị viên", "color": "red"}, 201, &byAdmin)
	admin.call("PATCH", "/labels/"+byAdmin.ID, body{"name": "Đã sửa", "color": "blue"}, 200, &byAdmin)
	admin.call("DELETE", "/labels/"+byAdmin.ID, nil, 204, nil)
	tagged := member.newCard(column, "Gắn nhãn")
	member.call("PATCH", "/cards/"+tagged.ID, body{"version": 1, "labelIds": []string{label.ID}}, 200, &tagged)
	e.equal(tagged.LabelIDs, []string{label.ID})

	viewer.board(board)
	member.newCard(column, "Thành viên tạo được")
	stranger.call("GET", "/boards/"+board, nil, 404, nil)
	stranger.call("GET", "/workspaces/"+ws, nil, 404, nil)
	owner.call("GET", "/boards/khong-phai-uuid", nil, 404, nil)

	// Không thể dùng cột hoặc nhãn của bảng khác làm đường vòng.
	_, foreign := stranger.newBoard()
	foreignColumn := stranger.board(foreign).Columns[0].ID
	owner.call("POST", "/cards/"+card.ID+"/move", body{"columnId": foreignColumn}, 409, nil)
	var foreignLabel store.Label
	stranger.call("POST", "/boards/"+foreign+"/labels", body{"name": "x", "color": "red"}, 201, &foreignLabel)
	owner.call("PATCH", "/cards/"+card.ID, body{"version": 1, "labelIds": []string{foreignLabel.ID}}, 400, nil)
	owner.call("PATCH", "/cards/"+card.ID, body{"version": 1, "assigneeId": stranger.id}, 400, nil)

	owner.raw("POST", "/workspaces", []byte(`{"name":"x"}`), map[string]string{"Origin": "http://evil.test", "Sec-Fetch-Site": "cross-site"}, 403, nil)
}

func TestMoveCardsAndColumns(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@t.vn")
	_, board := a.newBoard()
	columns := a.board(board).Columns
	names := []string{}
	for _, c := range columns {
		names = append(names, c.Name)
	}
	e.equal(names, store.DefaultColumns)
	todo, doing := columns[0].ID, columns[1].ID
	one, two, three := a.newCard(todo, "1"), a.newCard(todo, "2"), a.newCard(todo, "3")

	a.call("POST", "/cards/"+three.ID+"/move", body{"columnId": todo, "afterId": nil}, 200, nil)
	e.equal(a.board(board).titles(todo), []string{"3", "1", "2"})
	a.call("POST", "/cards/"+three.ID+"/move", body{"columnId": todo, "afterId": one.ID}, 200, nil)
	e.equal(a.board(board).titles(todo), []string{"1", "3", "2"})
	a.call("POST", "/cards/"+two.ID+"/move", body{"columnId": doing}, 200, nil)
	v := a.board(board)
	e.equal(v.titles(todo), []string{"1", "3"})
	e.equal(v.titles(doing), []string{"2"})
	a.call("POST", "/cards/"+one.ID+"/move", body{"columnId": todo, "afterId": two.ID}, 409, nil) // mốc đã sang cột khác

	if columns[0].IsDone || !columns[2].IsDone {
		t.Fatal("chỉ cột cuối mặc định là cột hoàn thành")
	}
	a.call("PATCH", "/columns/"+doing, body{"done": true}, 204, nil)
	if !a.board(board).Columns[1].IsDone {
		t.Fatal("chưa đánh dấu cột hoàn thành")
	}
	a.call("PATCH", "/boards/"+board, body{"done": true}, 400, nil)

	a.call("POST", "/columns/"+todo+"/move", body{"afterId": columns[2].ID}, 204, nil)
	names = nil
	for _, c := range a.board(board).Columns {
		names = append(names, c.Name)
	}
	e.equal(names, []string{"Đang làm", "Xong", "Cần làm"})
}

// Nhiều người kéo cùng lúc vào cùng một chỗ: không mất thẻ, không trùng vị trí.
func TestConcurrentMoves(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@t.vn")
	_, board := a.newBoard()
	columns := a.board(board).Columns
	anchor := a.newCard(columns[1].ID, "mốc")
	a.newCard(columns[1].ID, "cuối")
	const n = 40
	var wg sync.WaitGroup
	for i := range n {
		card := a.newCard(columns[0].ID, fmt.Sprint(i))
		wg.Go(func() {
			raw := fmt.Sprintf(`{"columnId":%q,"afterId":%q}`, columns[1].ID, anchor.ID)
			res, err := a.http.Post(a.url+"/api/cards/"+card.ID+"/move", "application/json", strings.NewReader(raw))
			if err != nil {
				t.Error(err)
				return
			}
			res.Body.Close()
			if res.StatusCode != 200 {
				t.Errorf("move = %d", res.StatusCode)
			}
		})
	}
	wg.Wait()

	v := a.board(board)
	titles := v.titles(columns[1].ID)
	if len(titles) != n+2 || titles[0] != "mốc" || titles[n+1] != "cuối" {
		t.Fatalf("thứ tự sai: %v", titles)
	}
	seen := map[int64]bool{}
	for _, c := range v.Cards {
		if seen[c.Position] {
			t.Fatalf("trùng vị trí %d", c.Position)
		}
		seen[c.Position] = true
	}
}

func TestEditCardConflict(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@t.vn")
	_, board := a.newBoard()
	columns := a.board(board).Columns
	card := a.newCard(columns[0].ID, "Cũ")
	path := "/cards/" + card.ID

	var updated store.Card
	a.call("PATCH", path, body{"version": 1, "title": "Mới", "assigneeId": a.id, "dueDate": "2027-01-15", "priority": "high"}, 200, &updated)
	if updated.Version != 2 || updated.Title != "Mới" || *updated.AssigneeID != a.id || *updated.DueDate != "2027-01-15" {
		t.Fatalf("%+v", updated)
	}

	var conflict struct {
		Error struct {
			Code    string
			Current store.Card
		}
	}
	a.call("PATCH", path, body{"version": 1, "title": "Ghi đè"}, 409, &conflict)
	if conflict.Error.Code != "version_conflict" || conflict.Error.Current.Title != "Mới" {
		t.Fatalf("%+v", conflict)
	}

	// Kéo thẻ không làm hỏng việc sửa nội dung đang dở.
	a.call("POST", path+"/move", body{"columnId": columns[1].ID}, 200, nil)
	a.call("PATCH", path, body{"version": 2, "assigneeId": nil, "dueDate": nil}, 200, &updated)
	if updated.AssigneeID != nil || updated.DueDate != nil || updated.Title != "Mới" || updated.Priority != "high" {
		t.Fatalf("PATCH chỉ được đổi trường đã gửi: %+v", updated)
	}
	a.call("PATCH", path, body{"version": 3, "dueDate": "2027-02-30"}, 422, nil)
	a.call("PATCH", path, body{"version": 3, "title": "   "}, 422, nil)
}

func TestArchive(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@t.vn")
	_, board := a.newBoard()
	column := a.board(board).Columns[0].ID
	card, kept := a.newCard(column, "Lưu trữ"), a.newCard(column, "Ở lại")

	a.call("POST", "/cards/"+card.ID+"/archive", nil, 204, nil)
	e.equal(a.board(board).titles(column), []string{"Ở lại"})
	a.call("PATCH", "/columns/"+column, body{"archived": true}, 204, nil)
	if v := a.board(board); len(v.Columns) != 2 || len(v.Cards) != 0 {
		t.Fatalf("cột đã lưu trữ vẫn hiện: %+v", v)
	}
	a.call("POST", "/cards/"+card.ID+"/restore", nil, 409, nil)
	a.call("POST", "/columns/"+column+"/cards", body{"title": "x"}, 409, nil)

	var archived struct {
		Columns []store.ArchivedColumn
		Cards   []store.ArchivedCard
	}
	a.call("GET", "/boards/"+board+"/archived", nil, 200, &archived)
	if len(archived.Columns) != 1 || len(archived.Cards) != 1 || !archived.Cards[0].ColumnArchived {
		t.Fatalf("%+v", archived)
	}
	a.call("PATCH", "/columns/"+column, body{"archived": false}, 204, nil)
	a.call("POST", "/cards/"+card.ID+"/restore", nil, 204, nil)
	v := a.board(board)
	e.equal(v.titles(column), []string{"Ở lại", "Lưu trữ"})
	if v.Columns[2].ID != column {
		t.Fatal("cột khôi phục phải nằm cuối bảng")
	}

	a.call("PATCH", "/boards/"+board, body{"archived": true}, 204, nil)
	a.board(board)
	a.call("PATCH", "/cards/"+kept.ID, body{"version": 1, "title": "x"}, 409, nil)
	a.call("PATCH", "/boards/"+board, body{"archived": false}, 204, nil)
	a.call("PATCH", "/cards/"+kept.ID, body{"version": 1, "title": "x"}, 200, nil)
}
