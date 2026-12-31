package httpapi

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"taskboard/api/internal/store"
)

func (c *client) search(q string) (hits []store.SearchHit) {
	c.Helper()
	c.call("GET", "/search?q="+url.QueryEscape(q), nil, 200, &hits)
	return hits
}

func TestSearch(t *testing.T) {
	e := newEnv(t)
	a, stranger := e.signUp("a@t.vn"), e.signUp("b@t.vn")
	_, board := a.newBoard()
	columns := a.board(board).Columns
	booking := a.newCard(columns[0].ID, "Trùng lịch khi Đặt cùng giờ")
	email := a.newCard(columns[1].ID, "Gửi email")
	a.call("PATCH", "/cards/"+email.ID, body{"version": 1, "description": strings.Repeat("Mở đầu dài. ", 20) + "Nhắc khách trước giờ hẹn, giảm 100% phí"}, 200, nil)
	talk := a.newCard(columns[0].ID, "Khác")
	a.call("POST", "/cards/"+talk.ID+"/comments", body{"body": "<@" + a.id + "> xem giúp thẻ đặt cọc nhé"}, 201, nil)

	titles := func(q string) []string {
		out := []string{}
		for _, h := range a.search(q) {
			out = append(out, h.Title+":"+h.Match)
		}
		return out
	}
	for q, want := range map[string][]string{
		"dat":                  {"Trùng lịch khi Đặt cùng giờ:title", "Khác:comment"}, // tiêu đề đứng trước bình luận
		"ĐẶT lich":             {"Trùng lịch khi Đặt cùng giờ:title"},                 // đủ mọi từ, không cần liền nhau
		"\u0111a\u0323\u0306t": {"Trùng lịch khi Đặt cùng giờ:title", "Khác:comment"}, // gõ bằng dấu rời như trên macOS
		"email hen":            {"Gửi email:description"},                             // một từ ở tiêu đề, một từ ở mô tả
		"100%":                 {"Gửi email:description"},
		"1%0":                  {}, // % là chữ thường, không phải ký tự đại diện
		"_":                    {},
		`\`:                    {},
		"   ":                  {},
		a.id[:8]:               {}, // mã người được nhắc không phải là chữ
	} {
		got := titles(q)
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Errorf("tìm %q: %v, want %v", q, got, want)
		}
	}
	if s := a.search("nhac khach")[0].Snippet; !strings.HasPrefix(s, "…") || !strings.Contains(s, "Nhắc khách") {
		t.Errorf("đoạn trích = %q", s)
	}
	if hits := stranger.search("dat"); len(hits) != 0 {
		t.Fatalf("người ngoài nhóm tìm thấy %v", hits)
	}

	a.call("POST", "/cards/"+booking.ID+"/archive", nil, 204, nil)
	a.call("PATCH", "/columns/"+columns[1].ID, body{"archived": true}, 204, nil)
	e.equal(titles("dat"), []string{"Khác:comment"})
	e.equal(titles("email"), []string{})
	a.call("GET", "/search?q="+strings.Repeat("a", 201), nil, 400, nil)
	a.call("GET", "/search?q=%00", nil, 400, nil)
	a.call("GET", "/search?q=%ff", nil, 400, nil)
	a.search(strings.Repeat("a ", 100)) // nhiều từ thì chỉ dùng mười từ đầu
	e.client().call("GET", "/search?q=dat", nil, 401, nil)
}

type activityView struct {
	Items []struct {
		ID        int64
		ActorID   string
		CardID    *string
		CardTitle *string
		Action    string
		Data      json.RawMessage
	}
	More    bool
	People  []personDTO
	Columns []store.ColumnName
}

func TestActivity(t *testing.T) {
	e := newEnv(t)
	a, b, stranger := e.signUp("a@t.vn"), e.signUp("b@t.vn"), e.signUp("c@t.vn")
	ws, board := a.newBoard()
	if err := e.store.AddMember(t.Context(), ws, b.id, "viewer"); err != nil {
		t.Fatal(err)
	}
	columns := a.board(board).Columns
	card := a.newCard(columns[0].ID, "Thẻ")
	var red, blue store.Label
	a.call("POST", "/boards/"+board+"/labels", body{"name": "Đỏ", "color": "red"}, 201, &red)
	a.call("POST", "/boards/"+board+"/labels", body{"name": "Xanh", "color": "blue"}, 201, &blue)

	version := 1
	last := func() string {
		t.Helper()
		var v activityView
		a.call("GET", "/cards/"+card.ID+"/activity", nil, 200, &v)
		return string(v.Items[0].Data)
	}
	for _, step := range []struct {
		patch body
		want  string
	}{
		{body{"title": "Mới", "priority": "none"}, `{"changes":{"title":{"to":"Mới","from":"Thẻ"}}}`}, // ưu tiên không đổi nên không ghi
		{body{"description": "Bí mật"}, `{"changes":{"description":{}}}`},
		{body{"dueDate": "2027-01-31", "assigneeId": b.id}, `{"changes":{"dueDate":{"to":"2027-01-31","from":null},"assigneeId":{"to":"` + b.id + `","from":null}}}`},
		{body{"labelIds": []string{red.ID}}, `{"changes":{"labelIds":{"added":["Đỏ"],"removed":[]}}}`},
		{body{"labelIds": []string{blue.ID, blue.ID}}, `{"changes":{"labelIds":{"added":["Xanh"],"removed":["Đỏ"]}}}`},
	} {
		step.patch["version"] = version
		a.call("PATCH", "/cards/"+card.ID, step.patch, 200, nil)
		version++
		if got := last(); got != step.want {
			t.Fatalf("lịch sử = %s\nwant %s", got, step.want)
		}
	}
	var same store.Card
	a.call("PATCH", "/cards/"+card.ID, body{"version": version, "title": "Mới", "labelIds": []string{blue.ID}}, 200, &same)
	if same.Version != version || last() != `{"changes":{"labelIds":{"added":["Xanh"],"removed":["Đỏ"]}}}` {
		t.Fatal("lưu mà không đổi gì thì không được ghi lịch sử")
	}

	// Người rời nhóm vẫn có tên trong lịch sử.
	b.call("DELETE", "/workspaces/"+ws+"/members/"+b.id, nil, 204, nil)
	if got, want := last(), `{"changes":{"assigneeId":{"to":null,"from":"`+b.id+`"}}}`; got != want {
		t.Fatalf("lịch sử = %s, want %s", got, want)
	}
	var v activityView
	a.call("GET", "/boards/"+board+"/activity", nil, 200, &v)
	if v.Items[0].ActorID != b.id || *v.Items[0].CardTitle != "Mới" || len(v.People) != 2 || len(v.Columns) != 3 {
		t.Fatalf("lịch sử bảng = %+v", v)
	}
	b.call("GET", "/boards/"+board+"/activity", nil, 404, nil)
	stranger.call("GET", "/cards/"+card.ID+"/activity", nil, 404, nil)

	// Đọc hết từng trang: không sót, không lặp, và lịch sử của thẻ khác không lẫn vào.
	for i := range 35 {
		a.newCard(columns[0].ID, fmt.Sprint(i))
	}
	total, before := 0, ""
	for page := 1; ; page++ {
		v = activityView{}
		a.call("GET", "/boards/"+board+"/activity"+before, nil, 200, &v)
		total += len(v.Items)
		if !v.More {
			break
		}
		before = fmt.Sprintf("?before=%d", v.Items[len(v.Items)-1].ID)
	}
	var logged int
	if err := e.pool.QueryRow(t.Context(), `SELECT count(*) FROM activity_logs WHERE board_id = $1`, board).Scan(&logged); err != nil {
		t.Fatal(err)
	}
	if total != logged || total <= 30 {
		t.Fatalf("đọc được %d dòng, có %d", total, logged)
	}
	v = activityView{}
	a.call("GET", "/cards/"+card.ID+"/activity", nil, 200, &v)
	if v.More || len(v.Items) != 7 {
		t.Fatalf("lịch sử thẻ có %d dòng", len(v.Items))
	}
	for _, bad := range []string{"x", "-1", "0", "99999999999999999999"} {
		a.call("GET", "/boards/"+board+"/activity?before="+bad, nil, 400, nil)
	}
}

func TestStats(t *testing.T) {
	e := newEnv(t)
	a, stranger := e.signUp("a@t.vn"), e.signUp("b@t.vn")
	_, board := a.newBoard()
	columns := a.board(board).Columns
	type stats struct {
		Weeks []struct {
			Start         string
			Created, Done int
		}
		MedianDays *float64
	}
	read := func() (s stats) {
		t.Helper()
		a.call("GET", "/boards/"+board+"/stats", nil, 200, &s)
		return s
	}
	s := read()
	if len(s.Weeks) != 8 || s.MedianDays != nil {
		t.Fatalf("bảng trống: %+v", s)
	}
	if first, err := time.Parse(time.DateOnly, s.Weeks[0].Start); err != nil || first.Weekday() != time.Monday {
		t.Fatalf("tuần đầu %s không phải thứ Hai", s.Weeks[0].Start)
	}

	// Ba thẻ mất 2, 4 và 100 ngày, xong hai tuần trước; một trong số đó đã lưu trữ.
	for i, days := range []int{2, 4, 100} {
		card := a.newCard(columns[0].ID, "Xong")
		a.call("POST", "/cards/"+card.ID+"/move", body{"columnId": columns[2].ID}, 200, nil)
		e.exec(`UPDATE cards SET created_at = now() - make_interval(days => 14 + $2) WHERE id = $1`, card.ID, days)
		e.exec(`UPDATE activity_logs SET created_at = now() - interval '14 days' WHERE card_id = $1`, card.ID)
		if i == 0 {
			a.call("POST", "/cards/"+card.ID+"/archive", nil, 204, nil)
		}
	}
	// Thẻ bị kéo ngược ra khỏi cột hoàn thành không tính là xong.
	back := a.newCard(columns[0].ID, "Làm lại")
	a.call("POST", "/cards/"+back.ID+"/move", body{"columnId": columns[2].ID}, 200, nil)
	a.call("POST", "/cards/"+back.ID+"/move", body{"columnId": columns[1].ID}, 200, nil)

	s = read()
	if s.Weeks[5].Done != 3 || s.Weeks[7].Done != 0 || s.Weeks[7].Created != 1 {
		t.Fatalf("theo tuần: %+v", s.Weeks)
	}
	if s.MedianDays == nil || *s.MedianDays < 3.99 || *s.MedianDays > 4.01 {
		t.Fatalf("trung vị = %v, want 4", s.MedianDays)
	}
	stranger.call("GET", "/boards/"+board+"/stats", nil, 404, nil)
}
