package httpapi

import (
	"testing"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

func (c *client) boardLinks() (links []store.BoardLink) {
	c.Helper()
	c.call("GET", "/boards", nil, 200, &links)
	return links
}

func TestShortcuts(t *testing.T) {
	e := newEnv(t)
	owner, viewer, stranger := e.signUp("a@t.vn"), e.signUp("b@t.vn"), e.signUp("c@t.vn")
	ws, board := owner.newBoard()
	if err := e.store.AddMember(t.Context(), ws, viewer.id, authz.Viewer); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/star", "/opened"} {
		method := map[string]string{"/star": "PUT", "/opened": "POST"}[path]
		viewer.call(method, "/boards/"+board+path, nil, 204, nil)
		viewer.call(method, "/boards/"+board+path, nil, 204, nil) // gọi lại cũng không sao
		stranger.call(method, "/boards/"+board+path, nil, 404, nil)
		e.client().call(method, "/boards/"+board+path, nil, 401, nil)
	}
	if l := viewer.boardLinks(); len(l) != 1 || !l[0].Starred || l[0].OpenedAt == nil || l[0].WorkspaceID != ws {
		t.Fatalf("lối tắt của người xem = %+v", l)
	}
	if l := owner.boardLinks(); len(l) != 1 || l[0].Starred || l[0].OpenedAt != nil {
		t.Fatalf("lối tắt của người này lọt sang người khác: %+v", l)
	}
	if l := stranger.boardLinks(); len(l) != 0 {
		t.Fatalf("người ngoài nhóm thấy %+v", l)
	}

	viewer.call("DELETE", "/boards/"+board+"/star", nil, 204, nil)
	if l := viewer.boardLinks(); l[0].Starred || l[0].OpenedAt == nil {
		t.Fatalf("bỏ sao phải giữ lần mở: %+v", l)
	}
	owner.call("PATCH", "/boards/"+board, body{"archived": true}, 204, nil)
	if l := viewer.boardLinks(); len(l) != 0 {
		t.Fatalf("bảng đã lưu trữ vẫn hiện: %+v", l)
	}
	owner.call("PATCH", "/boards/"+board, body{"archived": false}, 204, nil)
	owner.call("DELETE", "/workspaces/"+ws+"/members/"+viewer.id, nil, 204, nil)
	if l := viewer.boardLinks(); len(l) != 0 {
		t.Fatalf("rời nhóm rồi vẫn thấy %+v", l)
	}
}

func TestMyCards(t *testing.T) {
	e := newEnv(t)
	owner, member := e.signUp("a@t.vn"), e.signUp("b@t.vn")
	ws, board := owner.newBoard()
	if err := e.store.AddMember(t.Context(), ws, member.id, authz.Member); err != nil {
		t.Fatal(err)
	}
	columns := owner.board(board).Columns
	titles := func(c *client, list string) []string {
		t.Helper()
		var cards []store.MyCard
		c.call("GET", "/me/cards/"+list, nil, 200, &cards)
		out := []string{}
		for _, card := range cards {
			out = append(out, card.Title)
		}
		return out
	}
	add := func(title string, patch body) store.Card {
		t.Helper()
		card := owner.newCard(columns[0].ID, title)
		patch["version"], patch["assigneeId"] = 1, member.id
		owner.call("PATCH", "/cards/"+card.ID, patch, 200, nil)
		return card
	}
	owner.newCard(columns[0].ID, "Chưa giao")
	add("Không hạn", body{})
	add("Không hạn, gấp", body{"priority": "urgent"})
	add("Hạn sau", body{"dueDate": "2030-02-01"})
	first := add("Hạn trước", body{"dueDate": "2030-01-01"})
	done := add("Đã xong", body{})
	owner.call("POST", "/cards/"+done.ID+"/move", body{"columnId": columns[2].ID}, 200, nil)
	gone := add("Đã lưu trữ", body{})
	owner.call("POST", "/cards/"+gone.ID+"/archive", nil, 204, nil)

	e.equal(titles(member, "assigned"), []string{"Hạn trước", "Hạn sau", "Không hạn, gấp", "Không hạn"})
	e.equal(titles(owner, "assigned"), []string{})
	e.equal(titles(member, "worked"), []string{})
	e.equal(titles(owner, "worked")[:2], []string{"Đã xong", "Hạn trước"}) // mới làm nhất đứng đầu, kể cả thẻ đã xong

	member.call("POST", "/cards/"+first.ID+"/move", body{"columnId": columns[1].ID}, 200, nil)
	var cards []store.MyCard
	member.call("GET", "/me/cards/worked", nil, 200, &cards)
	if len(cards) != 1 || cards[0].ID != first.ID || cards[0].WorkedAt == nil || cards[0].ColumnName != columns[1].Name || cards[0].ColumnFirst || cards[0].ColumnDone {
		t.Fatalf("thẻ vừa làm = %+v", cards)
	}

	owner.call("PATCH", "/boards/"+board, body{"archived": true}, 204, nil)
	e.equal(titles(member, "assigned"), []string{})
	owner.call("PATCH", "/boards/"+board, body{"archived": false}, 204, nil)
	owner.call("DELETE", "/workspaces/"+ws+"/members/"+member.id, nil, 204, nil)
	e.equal(titles(member, "assigned"), []string{})
	e.equal(titles(member, "worked"), []string{})
	e.client().call("GET", "/me/cards/assigned", nil, 401, nil)
}
