package httpapi

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"taskboard/api/internal/mail"
	"taskboard/api/internal/store"
)

// inviteStatus trả về trạng thái thư của lời mời mới nhất gửi tới email này.
func (c *client) inviteStatus(ws, email string) string {
	c.Helper()
	var list []store.Invite
	c.call("GET", "/workspaces/"+ws+"/invites", nil, 200, &list)
	for _, i := range list {
		if i.Email != nil && *i.Email == email && i.EmailStatus != nil {
			return *i.EmailStatus
		}
	}
	return ""
}

func (e env) exec(sql string, args ...any) {
	e.Helper()
	if _, err := e.pool.Exec(context.Background(), sql, args...); err != nil {
		e.Fatal(err)
	}
}

func (e env) count(where string) (n int) {
	e.Helper()
	if err := e.pool.QueryRow(context.Background(), `SELECT count(*) FROM email_jobs WHERE `+where).Scan(&n); err != nil {
		e.Fatal(err)
	}
	return n
}

func TestInviteEmailStatus(t *testing.T) {
	e := newEnv(t)
	owner := e.signUp("o@t.vn")
	ws, _ := owner.newBoard()
	invite := func(email string) {
		owner.call("POST", "/workspaces/"+ws+"/invites", body{"email": email, "role": "member"}, 201, nil)
	}
	want := func(email, status string) {
		t.Helper()
		if got := owner.inviteStatus(ws, email); got != status {
			t.Fatalf("%s: trạng thái %q, cần %q", email, got, status)
		}
	}

	invite("a@t.vn")
	want("a@t.vn", "pending")
	e.deliver()
	want("a@t.vn", "sent")

	// Lỗi tạm thời: chờ tới lượt mới thử lại, hết 4 lần thì bỏ.
	invite("hong@t.vn")
	for range 3 {
		e.deliver()
		want("hong@t.vn", "retrying")
		if n := e.count(`recipient = 'hong@t.vn' AND run_at > now() + interval '50 seconds'`); n != 1 {
			t.Fatal("thư hỏng phải chờ trước khi gửi lại")
		}
		e.exec(`UPDATE email_jobs SET run_at = now() WHERE status = 'pending'`)
	}
	e.deliver()
	want("hong@t.vn", "failed")

	// Lỗi vĩnh viễn: bỏ ngay.
	invite("khongco@t.vn")
	e.deliver()
	want("khongco@t.vn", "failed")

	if n := e.count(`body IS NOT NULL`); n != 0 {
		t.Fatalf("%d thư đã xong vẫn giữ link mời", n)
	}
	invite("hong@t.vn") // mời lại sau khi hỏng
	want("hong@t.vn", "pending")
}

func TestRevokedInviteIsNotSent(t *testing.T) {
	e := newEnv(t)
	owner := e.signUp("o@t.vn")
	ws, _ := owner.newBoard()
	path := "/workspaces/" + ws + "/invites"
	var out struct{ Invite store.Invite }
	owner.call("POST", path, body{"email": "a@t.vn", "role": "member"}, 201, &out)
	owner.call("DELETE", path+"/"+out.Invite.ID, nil, 204, nil)
	owner.call("POST", path, body{"email": "b@t.vn", "role": "viewer"}, 201, nil)
	owner.call("POST", path, body{"email": "b@t.vn", "role": "member"}, 201, nil) // thay thư chưa gửi
	e.deliver()
	if m := <-e.mail; m.to != "b@t.vn" || len(e.mail) != 0 {
		t.Fatalf("gửi thừa: %+v, còn %d thư", m, len(e.mail))
	}
}

func TestCrashedWorker(t *testing.T) {
	e, ctx := newEnv(t), context.Background()
	owner := e.signUp("o@t.vn")
	ws, _ := owner.newBoard()
	owner.call("POST", "/workspaces/"+ws+"/invites", body{"email": "a@t.vn", "role": "member"}, 201, nil)

	lost, err := e.store.ClaimEmail(ctx, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.store.ClaimEmail(ctx, time.Minute); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("thư đang được giữ mà vẫn nhận được: %v", err)
	}
	e.exec(`UPDATE email_jobs SET run_at = now()`) // hết hạn giữ
	again, err := e.store.ClaimEmail(ctx, time.Minute)
	if err != nil || again.ID != lost.ID || again.Attempt != 2 {
		t.Fatalf("%+v %v", again, err)
	}
	// Worker cũ tỉnh lại muộn thì không được ghi đè kết quả của worker mới.
	if err := e.store.EmailFailed(ctx, lost, "muộn"); err != nil {
		t.Fatal(err)
	}
	if got := owner.inviteStatus(ws, "a@t.vn"); got != "pending" {
		t.Fatalf("trạng thái %q", got)
	}
	if err := e.store.EmailSent(ctx, again); err != nil {
		t.Fatal(err)
	}
	if got := owner.inviteStatus(ws, "a@t.vn"); got != "sent" {
		t.Fatalf("trạng thái %q", got)
	}
}

func TestConcurrentWorkers(t *testing.T) {
	e := newEnv(t)
	const mails = 40
	for i := range mails {
		e.exec(fmt.Sprintf(`INSERT INTO email_jobs (recipient, subject, body) VALUES ('%d@t.vn', 's', 'b')`, i))
	}
	sender := make(fakeMail, 2*mails)
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			w := mail.Worker{Store: e.store, Sender: sender}
			for {
				worked, err := w.SendNext(context.Background())
				if err != nil {
					t.Error(err)
				}
				if !worked || err != nil {
					return
				}
			}
		})
	}
	wg.Wait()
	close(sender)
	seen := map[string]bool{}
	for m := range sender {
		if seen[m.to] {
			t.Errorf("gửi trùng tới %s", m.to)
		}
		seen[m.to] = true
	}
	if len(seen) != mails || e.count(`status = 'sent'`) != mails {
		t.Fatalf("gửi %d/%d thư", len(seen), mails)
	}
}
