package httpapi

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

type details struct {
	Checklist   []store.ChecklistItem
	Comments    []store.Comment
	Attachments []store.Attachment
	People      []personDTO
}

func (c *client) details(cardID string) (d details) {
	c.Helper()
	c.call("GET", "/cards/"+cardID+"/details", nil, 200, &d)
	return d
}

func (c *client) upload(cardID, name string, content []byte, want int) (a store.Attachment) {
	c.Helper()
	var out any
	if want == 201 {
		out = &a
	}
	c.raw("POST", "/cards/"+cardID+"/attachments?name="+url.QueryEscape(name), content, nil, want, out)
	return a
}

// stored đếm số file đang nằm trên đĩa sau khi dọn.
func (e env) stored() int {
	e.Helper()
	if err := e.files.Sweep(context.Background()); err != nil {
		e.Fatal(err)
	}
	entries, err := os.ReadDir(e.files.Dir)
	if err != nil {
		e.Fatal(err)
	}
	return len(entries)
}

func TestChecklist(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@t.vn")
	_, board := a.newBoard()
	card := a.newCard(a.board(board).Columns[0].ID, "Thẻ")

	var first store.ChecklistItem
	a.call("POST", "/cards/"+card.ID+"/checklist", body{"text": "  Việc một "}, 201, &first)
	a.call("POST", "/cards/"+card.ID+"/checklist", body{"text": "Việc hai"}, 201, nil)
	a.call("POST", "/cards/"+card.ID+"/checklist", body{"text": " "}, 422, nil)
	a.call("PATCH", "/checklist/"+first.ID, body{"done": true}, 204, nil)
	a.call("PATCH", "/checklist/"+first.ID, body{"text": "Việc 1"}, 204, nil)
	a.call("PATCH", "/checklist/"+first.ID, body{"text": ""}, 422, nil)

	d := a.details(card.ID)
	if len(d.Checklist) != 2 || d.Checklist[0] != (store.ChecklistItem{ID: first.ID, Text: "Việc 1", Done: true}) || d.Checklist[1].Text != "Việc hai" {
		t.Fatalf("checklist = %+v", d.Checklist)
	}
	if got := a.board(board).Cards[0]; got.ChecklistDone != 1 || got.ChecklistTotal != 2 || got.Version != 1 {
		t.Fatalf("card = %+v", got)
	}
	a.call("DELETE", "/checklist/"+first.ID, nil, 204, nil)
	a.call("DELETE", "/checklist/"+first.ID, nil, 404, nil)
	if d := a.details(card.ID); len(d.Checklist) != 1 {
		t.Fatalf("checklist = %+v", d.Checklist)
	}
}

func TestComments(t *testing.T) {
	e := newEnv(t)
	owner, member, other, stranger := e.signUp("o@t.vn"), e.signUp("m@t.vn"), e.signUp("n@t.vn"), e.signUp("s@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	e.add(ws, authz.Member, other)
	card := owner.newCard(owner.board(board).Columns[0].ID, "Thẻ")

	var comment store.Comment
	text := "Nhờ <@" + other.id + "> và <@" + stranger.id + "> xem"
	member.call("POST", "/cards/"+card.ID+"/comments", body{"body": text}, 201, &comment)
	member.call("POST", "/cards/"+card.ID+"/comments", body{"body": "  "}, 422, nil)
	people := map[string]bool{}
	for _, p := range owner.details(card.ID).People {
		people[p.ID] = true
	}
	// Nhắc mã của người ngoài nhóm không được làm lộ tên họ.
	if len(people) != 2 || !people[member.id] || !people[other.id] {
		t.Fatalf("people = %v", people)
	}

	// Chỉ tác giả được sửa, kể cả với chủ nhóm; xóa thì tác giả hoặc quản trị.
	owner.call("PATCH", "/comments/"+comment.ID, body{"body": "x"}, 403, nil)
	other.call("DELETE", "/comments/"+comment.ID, nil, 403, nil)
	stranger.call("DELETE", "/comments/"+comment.ID, nil, 404, nil)
	member.call("PATCH", "/comments/"+comment.ID, body{"body": "Đã sửa"}, 204, nil)
	d := owner.details(card.ID)
	if len(d.Comments) != 1 || d.Comments[0].Body != "Đã sửa" || d.Comments[0].EditedAt == nil || len(d.People) != 1 {
		t.Fatalf("details = %+v", d)
	}
	if got := owner.board(board).Cards[0].CommentCount; got != 1 {
		t.Fatalf("commentCount = %d", got)
	}

	// Người đã rời nhóm vẫn có tên ở bình luận cũ.
	member.call("DELETE", "/workspaces/"+ws+"/members/"+member.id, nil, 204, nil)
	if d := owner.details(card.ID); len(d.People) != 1 || d.People[0].ID != member.id {
		t.Fatalf("people = %+v", d.People)
	}
	owner.call("DELETE", "/comments/"+comment.ID, nil, 204, nil)
	if d := owner.details(card.ID); len(d.Comments) != 0 {
		t.Fatalf("comments = %+v", d.Comments)
	}
}

func TestAttachments(t *testing.T) {
	e := newEnv(t)
	owner, stranger := e.signUp("o@t.vn"), e.signUp("s@t.vn")
	ws, board := owner.newBoard()
	card := owner.newCard(owner.board(board).Columns[0].ID, "Thẻ")

	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	photo := owner.upload(card.ID, "ảnh.png", picture.Bytes(), 201)
	page := owner.upload(card.ID, "lừa.png", []byte("<html><script>alert(1)</script>"), 201)
	if photo.ImageType == nil || *photo.ImageType != "image/png" || page.ImageType != nil {
		t.Fatalf("photo = %+v, page = %+v", photo, page)
	}
	owner.upload(card.ID, " \n", nil, 422)
	owner.upload(card.ID, "to.bin", make([]byte, maxAttachmentBytes+1), 413)
	stranger.upload(card.ID, "x", nil, 404)

	fetch := func(c *client, id string) (*http.Response, []byte) {
		res, err := c.http.Get(c.url + "/api/attachments/" + id)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		return res, raw
	}
	res, raw := fetch(owner, photo.ID)
	if res.Header.Get("Content-Type") != "image/png" || !strings.HasPrefix(res.Header.Get("Content-Disposition"), "inline") || !bytes.Equal(raw, picture.Bytes()) {
		t.Fatalf("photo: %v", res.Header)
	}
	// Tên và phần mở rộng nói là ảnh, nhưng nội dung là HTML nên chỉ được tải về.
	res, _ = fetch(owner, page.ID)
	if res.Header.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(res.Header.Get("Content-Disposition"), "attachment") ||
		res.Header.Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(res.Header.Get("Content-Security-Policy"), "sandbox") {
		t.Fatalf("page: %v", res.Header)
	}
	if res, _ := fetch(stranger, photo.ID); res.StatusCode != 404 {
		t.Fatalf("người ngoài nhận %d", res.StatusCode)
	}
	if res, _ := fetch(e.client(), photo.ID); res.StatusCode != 401 {
		t.Fatalf("chưa đăng nhập nhận %d", res.StatusCode)
	}

	// Lần tải lên quá cỡ không để lại file, và file bị xóa hay mất theo nhóm đều được dọn khỏi đĩa.
	if n := e.stored(); n != 2 {
		t.Fatalf("có %d file, cần 2", n)
	}
	owner.call("DELETE", "/attachments/"+page.ID, nil, 204, nil)
	if n := e.stored(); n != 1 {
		t.Fatalf("có %d file, cần 1", n)
	}
	owner.call("DELETE", "/workspaces/"+ws, nil, 204, nil)
	if n := e.stored(); n != 0 {
		t.Fatalf("có %d file, cần 0", n)
	}
	var left int
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM file_trash`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("file_trash còn %d dòng, %v", left, err)
	}
}

func TestAttachmentLimitHoldsUnderConcurrency(t *testing.T) {
	e := newEnv(t)
	a := e.signUp("a@t.vn")
	_, board := a.newBoard()
	card := a.newCard(a.board(board).Columns[0].ID, "Thẻ")
	ctx := context.Background()
	if _, err := e.pool.Exec(ctx, `INSERT INTO attachments (id, card_id, name, size) SELECT gen_random_uuid(), $1, 'x', 0 FROM generate_series(1, $2)`, card.ID, store.MaxAttachments-1); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var saved int
	var all sync.WaitGroup
	for range 4 {
		all.Go(func() {
			_, err := e.files.Save(ctx, store.NewAttachment{BoardID: board, CardID: card.ID, UploaderID: a.id, Name: "x"}, strings.NewReader("x"))
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				saved++
			} else if err != store.ErrTooManyFiles {
				t.Error(err)
			}
		})
	}
	all.Wait()
	if saved != 1 || e.stored() != 1 {
		t.Fatalf("lưu được %d file, trên đĩa %d", saved, e.stored())
	}
	a.upload(card.ID, "x", nil, 409)
}

func TestSweepKeepsUploadsInProgress(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	uploading, abandoned := uuid.NewString(), uuid.NewString()
	if err := os.MkdirAll(e.files.Dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for id, hold := range map[string]time.Duration{uploading: time.Hour, abandoned: -time.Second} {
		if err := e.store.ReserveFile(ctx, id, hold); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(e.files.Path(id), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if n := e.stored(); n != 1 {
		t.Fatalf("có %d file, cần 1", n)
	}
	if _, err := os.Stat(e.files.Path(uploading)); err != nil {
		t.Fatal(err)
	}
}

func TestCardDetailsPermissions(t *testing.T) {
	e := newEnv(t)
	owner, viewer, stranger := e.signUp("o@t.vn"), e.signUp("v@t.vn"), e.signUp("s@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Viewer, viewer)
	card := owner.newCard(owner.board(board).Columns[0].ID, "Thẻ")
	var item, comment struct{ ID string }
	owner.call("POST", "/cards/"+card.ID+"/checklist", body{"text": "x"}, 201, &item)
	owner.call("POST", "/cards/"+card.ID+"/comments", body{"body": "x"}, 201, &comment)
	file := owner.upload(card.ID, "x.txt", []byte("x"), 201)

	writes := []struct {
		method, path string
		in           body
	}{
		{"POST", "/cards/" + card.ID + "/checklist", body{"text": "y"}},
		{"PATCH", "/checklist/" + item.ID, body{"done": true}},
		{"DELETE", "/checklist/" + item.ID, nil},
		{"POST", "/cards/" + card.ID + "/comments", body{"body": "y"}},
		{"PATCH", "/comments/" + comment.ID, body{"body": "y"}},
		{"DELETE", "/comments/" + comment.ID, nil},
		{"POST", "/cards/" + card.ID + "/attachments?name=y", nil},
		{"DELETE", "/attachments/" + file.ID, nil},
	}
	for _, w := range writes {
		viewer.call(w.method, w.path, w.in, 403, nil)
		stranger.call(w.method, w.path, w.in, 404, nil)
		e.client().call(w.method, w.path, w.in, 401, nil)
	}
	stranger.call("GET", "/cards/"+card.ID+"/details", nil, 404, nil)
	if d := viewer.details(card.ID); len(d.Checklist) != 1 || len(d.Comments) != 1 || len(d.Attachments) != 1 {
		t.Fatalf("details = %+v", d)
	}

	owner.call("PATCH", "/boards/"+board, body{"archived": true}, 204, nil)
	for _, w := range writes {
		owner.call(w.method, w.path, w.in, 409, nil)
	}
	owner.details(card.ID)
}
