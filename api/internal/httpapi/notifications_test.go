package httpapi

import (
	"context"
	"strings"
	"testing"
	"time"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/notify"
	"taskboard/api/internal/store"
)

func (c *client) notifications() (kinds []string, unread int) {
	c.Helper()
	var out struct {
		Items  []store.Notification
		Unread int
	}
	c.call("GET", "/notifications", nil, 200, &out)
	for _, n := range out.Items {
		kinds = append(kinds, n.Kind)
	}
	return kinds, out.Unread
}

func (c *client) wantNotifications(want ...string) {
	c.Helper()
	kinds, _ := c.notifications()
	c.equal(kinds, want)
}

// at chạy một lượt nhắc việc vào giờ cho trước, coi như người nhận đã có đủ thời gian để đọc.
func (e env) at(now time.Time) {
	e.Helper()
	w := notify.Worker{Store: e.store, AppURL: appURL, Location: time.UTC}
	if err := w.Work(context.Background(), now, 0); err != nil {
		e.Fatal(err)
	}
}

func midday(day string) time.Time {
	t, _ := time.Parse(time.DateOnly, day)
	return t.Add(12 * time.Hour)
}

func TestAssignedAndMentioned(t *testing.T) {
	e := newEnv(t)
	owner, member, stranger := e.signUp("o@t.vn"), e.signUp("m@t.vn"), e.signUp("s@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	card := owner.newCard(owner.board(board).Columns[0].ID, "Thẻ")
	assign := func(to any) {
		t.Helper()
		owner.call("PATCH", "/cards/"+card.ID, body{"version": card.Version, "assigneeId": to}, 200, &card)
	}

	assign(owner.id) // tự giao cho mình thì không cần báo
	owner.wantNotifications()
	assign(member.id)
	member.wantNotifications("assigned")
	owner.call("PATCH", "/cards/"+card.ID, body{"version": card.Version, "title": "Tên mới"}, 200, &card)
	assign(member.id) // không đổi người
	member.wantNotifications("assigned")
	assign(nil) // chưa đọc mà đã bị gỡ thì thông báo được rút lại
	member.wantNotifications()

	tag := "<@" + member.id + ">"
	var comment store.Comment
	owner.call("POST", "/cards/"+card.ID+"/comments", body{"body": "<@" + owner.id + "> <@" + stranger.id + "> " + tag + tag}, 201, &comment)
	owner.wantNotifications()
	stranger.wantNotifications()
	member.wantNotifications("mentioned")
	owner.call("PATCH", "/comments/"+comment.ID, body{"body": tag + " sửa chính tả"}, 204, nil)
	member.wantNotifications("mentioned")

	assign(member.id)
	if _, unread := member.notifications(); unread != 2 {
		t.Fatalf("unread = %d", unread)
	}
	var list struct{ Items []store.Notification }
	member.call("GET", "/notifications", nil, 200, &list)
	first := list.Items[0]
	if first.CardTitle != "Tên mới" || first.BoardID != board || *first.ActorName != "o@t.vn" {
		t.Fatalf("notification = %+v", first)
	}
	owner.call("POST", "/notifications/read", body{"id": first.ID}, 204, nil) // của người khác thì không có tác dụng
	if _, unread := member.notifications(); unread != 2 {
		t.Fatalf("unread = %d", unread)
	}
	member.call("POST", "/notifications/read", body{"id": first.ID}, 204, nil)
	if _, unread := member.notifications(); unread != 1 {
		t.Fatalf("unread = %d", unread)
	}
	member.call("POST", "/notifications/read", body{}, 204, nil)
	if _, unread := member.notifications(); unread != 0 {
		t.Fatalf("unread = %d", unread)
	}

	owner.call("DELETE", "/comments/"+comment.ID, nil, 204, nil)
	member.wantNotifications("assigned")
	owner.call("DELETE", "/workspaces/"+ws+"/members/"+member.id, nil, 204, nil)
	member.wantNotifications()
}

func TestDueReminders(t *testing.T) {
	e := newEnv(t)
	owner, member := e.signUp("o@t.vn"), e.signUp("m@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	columns := owner.board(board).Columns
	add := func(column int, due string) store.Card {
		card := owner.newCard(columns[column].ID, due)
		owner.call("PATCH", "/cards/"+card.ID, body{"version": 1, "assigneeId": owner.id, "dueDate": due}, 200, &card)
		return card
	}
	card := add(0, "2030-05-02")
	add(0, "2030-05-04") // còn xa
	add(0, "2030-04-30") // đã trễ từ trước
	add(2, "2030-05-02") // nằm trong cột hoàn thành
	hidden := add(0, "2030-05-02")
	owner.call("POST", "/cards/"+hidden.ID+"/archive", nil, 204, nil)
	owner.newCard(columns[0].ID, "Không ai phụ trách")

	e.at(midday("2030-05-01").Add(-5 * time.Hour)) // 7 giờ sáng, chưa tới giờ nhắc
	owner.wantNotifications()
	e.at(midday("2030-05-01"))
	e.at(midday("2030-05-01"))
	e.at(midday("2030-05-02")) // mỗi hạn chót chỉ nhắc một lần
	owner.wantNotifications("due_soon")

	owner.call("PATCH", "/cards/"+card.ID, body{"version": card.Version, "dueDate": "2030-05-20"}, 200, &card)
	owner.wantNotifications() // lời nhắc cũ hết đúng
	e.at(midday("2030-05-19"))
	owner.wantNotifications("due_soon")
	owner.call("PATCH", "/cards/"+card.ID, body{"version": card.Version, "assigneeId": member.id}, 200, &card)
	owner.wantNotifications() // thẻ đã sang người khác
	e.at(midday("2030-05-19"))
	member.wantNotifications("due_soon", "assigned")
}

func TestNotificationEmails(t *testing.T) {
	e := newEnv(t)
	owner, member := e.signUp("o@t.vn"), e.signUp("m@t.vn")
	seeded, err := e.store.CreateUser(context.Background(), "mau@demo.local", "Tài khoản mẫu")
	if err != nil {
		t.Fatal(err)
	}
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	if err := e.store.AddMember(context.Background(), ws, seeded.ID, authz.Member); err != nil {
		t.Fatal(err)
	}
	column := owner.board(board).Columns[0].ID
	assign := func(title, to string) {
		t.Helper()
		card := owner.newCard(column, title)
		owner.call("PATCH", "/cards/"+card.ID, body{"version": 1, "assigneeId": to}, 200, nil)
	}
	noMail := func() {
		t.Helper()
		e.deliver()
		select {
		case m := <-e.mail:
			t.Fatalf("không nên có thư: %+v", m)
		default:
		}
	}

	// Chưa hết thời gian chờ thì chưa gửi.
	assign("Một", member.id)
	assign("Hai", member.id)
	assign("Ba", seeded.ID) // chưa từng đăng nhập nên email chưa được xác minh
	w := notify.Worker{Store: e.store, AppURL: appURL, Location: time.UTC}
	if err := w.Work(context.Background(), time.Now(), time.Minute); err != nil {
		t.Fatal(err)
	}
	noMail()

	// Nhiều thông báo gộp vào một thư, và mỗi thông báo chỉ được gửi một lần.
	e.at(time.Now())
	if m := e.nextMail(); m.to != "m@t.vn" || !strings.Contains(m.body, "“Một”") || !strings.Contains(m.body, "“Hai”") || !strings.Contains(m.body, appURL+"/boards/"+board+"?card=") {
		t.Fatalf("mail = %+v", m)
	}
	e.at(time.Now())
	noMail()

	// Đọc trong ứng dụng rồi thì khỏi gửi.
	assign("Bốn", member.id)
	member.call("POST", "/notifications/read", body{}, 204, nil)
	e.at(time.Now())
	noMail()

	var me struct {
		Name               string
		EmailNotifications bool
	}
	member.call("GET", "/me", nil, 200, &me)
	if !me.EmailNotifications {
		t.Fatal("mặc định phải nhận email")
	}
	member.call("PATCH", "/me", body{"emailNotifications": false}, 200, &me)
	if me.EmailNotifications || me.Name != "m@t.vn" {
		t.Fatalf("me = %+v", me)
	}
	assign("Năm", member.id)
	e.at(time.Now())
	noMail()
}

func TestLiveCardDetailsAndNotifications(t *testing.T) {
	e := newEnv(t)
	owner, member := e.signUp("o@t.vn"), e.signUp("m@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	card := owner.newCard(owner.board(board).Columns[0].ID, "Thẻ")
	conn := member.live(board)
	conn.viewers(member.id)

	var item struct{ ID string }
	owner.call("POST", "/cards/"+card.ID+"/checklist", body{"text": "x"}, 201, &item)
	conn.changed("chi tiết thẻ")
	owner.call("PATCH", "/checklist/"+item.ID, body{"done": true}, 204, nil)
	conn.changed("chi tiết thẻ")
	file := owner.upload(card.ID, "x", []byte("x"), 201)
	conn.changed("chi tiết thẻ")
	owner.call("DELETE", "/attachments/"+file.ID, nil, 204, nil)
	conn.changed("chi tiết thẻ")
	owner.call("POST", "/cards/"+card.ID+"/comments", body{"body": "<@" + member.id + ">"}, 201, nil)
	conn.wait("notifications", "nhắc tên")
}
