package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"taskboard/api/internal/store"
)

func TestDeleteForever(t *testing.T) {
	e := newEnv(t)
	owner, member, stranger := e.signUp("o@t.vn"), e.signUp("m@t.vn"), e.signUp("s@t.vn")
	ws, board := owner.newBoard()
	if err := e.store.AddMember(t.Context(), ws, member.id, "member"); err != nil {
		t.Fatal(err)
	}
	columns := owner.board(board).Columns
	todo, doing := columns[0].ID, columns[1].ID
	card := owner.newCard(todo, "Thẻ thừa")
	owner.call("POST", "/cards/"+card.ID+"/comments", body{"body": "x"}, 201, nil)
	owner.raw("POST", "/cards/"+card.ID+"/attachments?name=a.txt", []byte("nội dung"), nil, 201, nil)

	// Phải lưu trữ trước, và chỉ quản trị viên trở lên được xóa.
	owner.call("DELETE", "/cards/"+card.ID, nil, 409, nil)
	owner.call("DELETE", "/columns/"+todo, nil, 409, nil)
	owner.call("POST", "/cards/"+card.ID+"/archive", nil, 204, nil)
	member.call("DELETE", "/cards/"+card.ID, nil, 403, nil)
	stranger.call("DELETE", "/cards/"+card.ID, nil, 404, nil)
	owner.call("PATCH", "/boards/"+board, body{"archived": true}, 204, nil)
	owner.call("DELETE", "/cards/"+card.ID, nil, 409, nil) // bảng lưu trữ chỉ đọc
	owner.call("PATCH", "/boards/"+board, body{"archived": false}, 204, nil)
	owner.call("DELETE", "/cards/"+card.ID, nil, 204, nil)
	owner.call("DELETE", "/cards/"+card.ID, nil, 404, nil)
	trashed := func() (n int) {
		t.Helper()
		if err := e.pool.QueryRow(t.Context(), `SELECT count(*) FROM file_trash`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if trashed() != 1 {
		t.Fatal("file của thẻ đã xóa phải được đưa vào diện dọn")
	}

	// Cột mất cùng cả thẻ đang mở lẫn thẻ lưu trữ riêng; thẻ từng đi qua cột đó thì không sao.
	moved := owner.newCard(doing, "Đã chuyển đi")
	owner.call("POST", "/cards/"+moved.ID+"/move", body{"columnId": columns[2].ID}, 200, nil)
	owner.newCard(doing, "Mất theo cột")
	hidden := owner.newCard(doing, "Mất theo dù đã lưu trữ")
	owner.call("POST", "/cards/"+hidden.ID+"/archive", nil, 204, nil)
	owner.call("PATCH", "/columns/"+doing, body{"archived": true}, 204, nil)
	var archived struct {
		Columns []store.ArchivedColumn
		Cards   []store.ArchivedCard
	}
	owner.call("GET", "/boards/"+board+"/archived", nil, 200, &archived)
	if archived.Columns[0].CardCount != 1 || len(archived.Cards) != 1 || archived.Cards[0].ColumnID != doing {
		t.Fatalf("%+v", archived)
	}
	member.call("DELETE", "/columns/"+doing, nil, 403, nil)
	stranger.call("DELETE", "/columns/"+doing, nil, 404, nil)
	owner.call("DELETE", "/columns/"+doing, nil, 204, nil)
	view := owner.board(board)
	if len(view.Columns) != 2 || len(view.Cards) != 1 || view.Cards[0].ID != moved.ID {
		t.Fatalf("%+v", view)
	}

	// Lịch sử vẫn nói được tên cột đã xóa, và thẻ chuyển ra từ cột đó vẫn tính là xong.
	var v activityView
	owner.call("GET", "/boards/"+board+"/activity", nil, 200, &v)
	var data struct {
		Name  string
		Cards int
	}
	if err := json.Unmarshal(v.Items[0].Data, &data); err != nil || v.Items[0].Action != "column.deleted" || data.Name != "Đang làm" || data.Cards != 2 {
		t.Fatalf("%s %s %v", v.Items[0].Action, v.Items[0].Data, err)
	}
	names := map[string]string{}
	for _, c := range v.Columns {
		names[c.ID] = c.Name
	}
	if names[doing] != "Đang làm" {
		t.Fatalf("tên cột trong lịch sử: %v", names)
	}
	found := false
	for _, a := range v.Items {
		found = found || a.Action == "card.deleted" && strings.Contains(string(a.Data), "Thẻ thừa")
	}
	if !found {
		t.Fatal("lịch sử không ghi việc xóa thẻ")
	}
	var stats store.BoardStats
	owner.call("GET", "/boards/"+board+"/stats", nil, 200, &stats)
	if stats.Weeks[7].Done != 1 || stats.Weeks[7].Created != 1 {
		t.Fatalf("%+v", stats.Weeks[7])
	}
}
