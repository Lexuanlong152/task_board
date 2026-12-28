package httpapi

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

var inviteLink = regexp.MustCompile(`http://app\.test/invite\?token=(\S+)`)

func tokenIn(t *testing.T, text string) string {
	t.Helper()
	m := inviteLink.FindStringSubmatch(text)
	if m == nil {
		t.Fatalf("không thấy link mời trong %q", text)
	}
	return m[1]
}

func (c *client) inviteLink(ws string, role authz.Role) string {
	c.Helper()
	var out struct{ URL string }
	c.call("POST", "/workspaces/"+ws+"/invites", body{"role": role, "days": 7}, 201, &out)
	return tokenIn(c.T, out.URL)
}

// roles trả về vai trò theo email, đọc bằng mắt của người gọi.
func (c *client) roles(ws string) map[string]authz.Role {
	c.Helper()
	var out struct {
		Members []struct {
			Email string
			Role  authz.Role
		}
	}
	c.call("GET", "/workspaces/"+ws, nil, 200, &out)
	roles := map[string]authz.Role{}
	for _, m := range out.Members {
		roles[m.Email] = m.Role
	}
	return roles
}

func (e env) add(ws string, role authz.Role, members ...*client) {
	e.Helper()
	for _, m := range members {
		if err := e.store.AddMember(context.Background(), ws, m.id, role); err != nil {
			e.Fatal(err)
		}
	}
}

func TestInviteByEmail(t *testing.T) {
	e := newEnv(t)
	owner, guest, other := e.signUp("o@t.vn"), e.signUp("g@t.vn"), e.signUp("x@t.vn")
	ws, board := owner.newBoard()
	path := "/workspaces/" + ws + "/invites"

	owner.call("POST", path, body{"email": "sai", "role": "member"}, 422, nil)
	owner.call("POST", path, body{"email": "o@t.vn", "role": "member"}, 409, nil)
	owner.call("POST", path, body{"email": "moi@t.vn", "role": "owner"}, 422, nil)

	var created map[string]any
	owner.call("POST", path, body{"email": " G@t.vn ", "role": "viewer"}, 201, &created)
	if created["url"] != nil {
		t.Fatal("lời mời qua email không được trả link về cho người mời")
	}
	old := tokenIn(t, e.nextMail().body)
	owner.call("POST", path, body{"email": "g@t.vn", "role": "member"}, 201, nil)
	m := e.nextMail()
	token := tokenIn(t, m.body)
	if m.to != "g@t.vn" {
		t.Fatalf("gửi nhầm tới %s", m.to)
	}
	var pending []store.Invite
	owner.call("GET", path, nil, 200, &pending)
	if len(pending) != 1 || pending[0].Role != authz.Member {
		t.Fatalf("mời lại phải thay lời mời cũ: %+v", pending)
	}

	var info struct {
		WorkspaceName string
		SignedInAs    *string
		IsMember      bool
	}
	e.client().call("POST", "/invites/lookup", body{"token": token}, 200, &info)
	if info.WorkspaceName != "Nhóm" || info.SignedInAs != nil {
		t.Fatalf("%+v", info)
	}
	e.client().call("POST", "/invites/lookup", body{"token": old}, 404, nil)
	e.client().call("POST", "/invites/accept", body{"token": token}, 401, nil)
	other.call("POST", "/invites/accept", body{"token": token}, 403, nil)
	guest.call("GET", "/boards/"+board, nil, 404, nil)
	guest.call("POST", "/invites/accept", body{"token": token}, 200, nil)
	guest.board(board)
	if got := owner.roles(ws)["g@t.vn"]; got != authz.Member {
		t.Fatalf("vai trò = %q", got)
	}
	guest.call("POST", "/invites/accept", body{"token": token}, 404, nil) // chỉ dùng một lần
}

func TestInviteLink(t *testing.T) {
	e := newEnv(t)
	owner, admin, a, b := e.signUp("o@t.vn"), e.signUp("ad@t.vn"), e.signUp("a@t.vn"), e.signUp("b@t.vn")
	ws, _ := owner.newBoard()
	path := "/workspaces/" + ws + "/invites"
	owner.call("POST", path, body{"role": "member", "days": 365}, 422, nil)

	token := owner.inviteLink(ws, authz.Viewer)
	for _, c := range []*client{a, b, a} { // nhiều người dùng chung, bấm lại không lỗi
		c.call("POST", "/invites/accept", body{"token": token}, 200, nil)
	}
	owner.call("POST", "/invites/accept", body{"token": token}, 200, nil)
	if got := owner.roles(ws); got["o@t.vn"] != authz.Owner || got["b@t.vn"] != authz.Viewer {
		t.Fatalf("link mời không được đổi vai trò có sẵn: %v", got)
	}

	// Thu hồi và hết hạn.
	var pending []store.Invite
	owner.call("GET", path, nil, 200, &pending)
	owner.call("DELETE", path+"/"+pending[0].ID, nil, 204, nil)
	e.client().call("POST", "/invites/lookup", body{"token": token}, 404, nil)
	if _, err := e.store.CreateInvite(context.Background(), store.NewInvite{WorkspaceID: ws, ActorID: owner.id, Role: authz.Member,
		TokenHash: hashToken("het-han"), ExpiresAt: time.Now().Add(-time.Minute)}); err != nil {
		t.Fatal(err)
	}
	admin.call("POST", "/invites/accept", body{"token": "het-han"}, 404, nil)

	// Người mời mất quyền thì link họ tạo cũng mất hiệu lực.
	e.add(ws, authz.Admin, admin)
	first := admin.inviteLink(ws, authz.Member)
	owner.call("PATCH", "/workspaces/"+ws+"/members/"+admin.id, body{"role": "member"}, 204, nil)
	e.client().call("POST", "/invites/lookup", body{"token": first}, 404, nil)
	owner.call("PATCH", "/workspaces/"+ws+"/members/"+admin.id, body{"role": "admin"}, 204, nil)
	second := admin.inviteLink(ws, authz.Member)
	owner.call("DELETE", "/workspaces/"+ws+"/members/"+admin.id, nil, 204, nil)
	e.client().call("POST", "/invites/lookup", body{"token": second}, 404, nil)
}

func TestMemberPermissions(t *testing.T) {
	e := newEnv(t)
	owner, admin, admin2, member, viewer, stranger := e.signUp("o@t.vn"), e.signUp("a@t.vn"), e.signUp("a2@t.vn"), e.signUp("m@t.vn"), e.signUp("v@t.vn"), e.signUp("s@t.vn")
	ws, _ := owner.newBoard()
	e.add(ws, authz.Admin, admin, admin2)
	e.add(ws, authz.Member, member)
	e.add(ws, authz.Viewer, viewer)
	root := "/workspaces/" + ws

	admin.call("POST", root+"/invites", body{"role": "admin", "days": 7}, 422, nil)
	owner.call("POST", root+"/invites", body{"role": "admin", "days": 7}, 201, nil)
	invite := body{"role": "viewer", "days": 7}
	for c, want := range map[*client]int{admin: 403, member: 403, viewer: 403, stranger: 404} {
		c.call("PATCH", root+"/members/"+viewer.id, body{"role": "admin"}, want, nil)
		c.call("DELETE", root, nil, want, nil)
		if c != admin {
			c.call("GET", root+"/invites", nil, want, nil)
			c.call("POST", root+"/invites", invite, want, nil)
			c.call("DELETE", root+"/invites/"+c.id, nil, want, nil)
			c.call("DELETE", root+"/members/"+admin.id, nil, want, nil)
		}
	}
	admin.call("DELETE", root+"/members/"+admin2.id, nil, 403, nil)
	admin.call("DELETE", root+"/members/"+owner.id, nil, 403, nil)
	owner.call("PATCH", root+"/members/"+viewer.id, body{"role": "hacker"}, 400, nil)
	owner.call("PATCH", root+"/members/"+stranger.id, body{"role": "member"}, 404, nil)

	admin.call("DELETE", root+"/members/"+member.id, nil, 204, nil)
	member.call("GET", root, nil, 404, nil)
	viewer.call("DELETE", root+"/members/"+viewer.id, nil, 204, nil) // tự rời nhóm
	owner.call("DELETE", root, nil, 204, nil)
	admin.call("GET", root, nil, 404, nil)
}

func TestLastOwner(t *testing.T) {
	e := newEnv(t)
	a, b := e.signUp("a@t.vn"), e.signUp("b@t.vn")
	ws, _ := a.newBoard()
	root := "/workspaces/" + ws + "/members/"
	e.add(ws, authz.Member, b)
	a.call("PATCH", root+a.id, body{"role": "member"}, 409, nil)
	a.call("DELETE", root+a.id, nil, 409, nil)
	a.call("PATCH", root+b.id, body{"role": "owner"}, 204, nil)

	// Hai chủ nhóm cùng lúc rời đi: phải còn lại đúng một người.
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for _, id := range []string{a.id, b.id} {
		wg.Go(func() { results <- e.store.RemoveMember(context.Background(), ws, id, id) })
	}
	wg.Wait()
	got := []error{<-results, <-results}
	if !slices.Contains(got, nil) || !slices.Contains(got, store.ErrLastOwner) {
		t.Fatalf("%v", got)
	}
}

func TestRemovedMemberIsUnassigned(t *testing.T) {
	e := newEnv(t)
	owner, member := e.signUp("o@t.vn"), e.signUp("m@t.vn")
	ws, board := owner.newBoard()
	e.add(ws, authz.Member, member)
	card := owner.newCard(owner.board(board).Columns[0].ID, "Thẻ")
	owner.call("PATCH", "/cards/"+card.ID, body{"version": 1, "assigneeId": member.id}, 200, nil)
	owner.call("DELETE", "/workspaces/"+ws+"/members/"+member.id, nil, 204, nil)
	if got := owner.board(board).Cards[0]; got.AssigneeID != nil || got.Version != 3 {
		t.Fatalf("%+v", got)
	}
}

func TestInviteMailMentionsPeople(t *testing.T) {
	e := newEnv(t)
	owner := e.signUp("o@t.vn")
	ws, _ := owner.newBoard()
	owner.call("POST", "/workspaces/"+ws+"/invites", body{"email": "moi@t.vn", "role": "member"}, 201, nil)
	if m := e.nextMail(); !strings.Contains(m.body, "o@t.vn mời bạn vào \"Nhóm\"") {
		t.Fatal(m.body)
	}
}
