package httpapi

import (
	"crypto/rand"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/go-chi/chi/v5"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

const emailInviteDays = 7

var linkInviteDays = []int{1, 7, 30}

func (s *Server) listInvites(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ManageMembers)
	if err != nil {
		return err
	}
	list, err := s.store.Invites(r.Context(), id)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, list)
}

// createInvite xếp email mời vào hàng đợi khi có Email, ngược lại trả về link. Token của lời mời qua
// email không được trả về, nên chỉ người mở được hộp thư mới dùng được.
func (s *Server) createInvite(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.Workspace, authz.ManageMembers)
	if err != nil {
		return err
	}
	in, err := readJSON[struct {
		Email *string
		Role  authz.Role
		Days  int
	}](w, r)
	if err != nil {
		return err
	}
	c := checks{}
	if in.Email != nil {
		*in.Email = normalizeEmail(*in.Email)
		c.email(*in.Email)
		in.Days = emailInviteDays
	} else if !slices.Contains(linkInviteDays, in.Days) {
		c["days"] = "Chọn thời hạn trong danh sách."
	}
	if !access.Role.CanInvite(in.Role) {
		c["role"] = "Bạn không thể mời với vai trò này."
	}
	if err := c.err(); err != nil {
		return err
	}
	user := currentUser(r)
	if in.Email != nil && !s.invites.allow(user.ID) {
		return apiError{status: 429, Code: "rate_limited", Message: "Bạn đã gửi quá nhiều lời mời. Hãy thử lại sau một giờ hoặc dùng link mời."}
	}

	token := rand.Text()
	url := s.cfg.AppURL + "/invite?token=" + token
	invite := store.NewInvite{
		WorkspaceID: id, ActorID: user.ID, Email: in.Email, Role: in.Role,
		TokenHash: hashToken(token), ExpiresAt: time.Now().AddDate(0, 0, in.Days),
	}
	out := map[string]any{}
	if in.Email == nil {
		out["url"] = url
	} else {
		ws, err := s.store.WorkspaceFor(r.Context(), user.ID, id)
		if err != nil {
			return err
		}
		invite.MailSubject = fmt.Sprintf("%s mời bạn vào %s", user.Name, ws.Name)
		invite.MailBody = fmt.Sprintf(
			"Chào bạn,\n\n%s mời bạn vào \"%s\" trên Task Board. Mở link sau để tham gia, link có hiệu lực trong %d ngày:\n\n%s\n\nHãy đăng nhập Google bằng đúng địa chỉ email này. Nếu bạn không quen người gửi, hãy bỏ qua email.\n",
			user.Name, ws.Name, in.Days, url)
	}
	if out["invite"], err = s.store.CreateInvite(r.Context(), invite); err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, out)
}

func (s *Server) deleteInvite(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ManageMembers)
	if err != nil {
		return err
	}
	inviteID := chi.URLParam(r, "inviteId")
	if !validID(inviteID) {
		return store.ErrNotFound
	}
	if err := s.store.DeleteInvite(r.Context(), id, inviteID); err != nil {
		return err
	}
	return noContent(w)
}

type tokenInput struct{ Token string }

// lookupInvite không cần đăng nhập: người được mời cần biết mình vào nhóm nào trước khi tạo
// tài khoản. Token nằm trong body thay vì URL để không lọt vào log truy cập.
func (s *Server) lookupInvite(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[tokenInput](w, r)
	if err != nil {
		return err
	}
	info, err := s.store.InviteByToken(r.Context(), hashToken(in.Token))
	if err != nil {
		return err
	}
	out := struct {
		store.InviteInfo
		SignedInAs *string `json:"signedInAs"`
		IsMember   bool    `json:"isMember"`
	}{InviteInfo: info}
	if _, err := r.Cookie(accessCookie); err == nil {
		user, err := s.sessionUser(r) // phiên hết hạn thì trả lỗi để giao diện làm mới rồi hỏi lại
		if err != nil {
			return err
		}
		out.SignedInAs = &user.Email
		if out.IsMember, err = s.store.IsMember(r.Context(), info.WorkspaceID, user.ID); err != nil {
			return err
		}
	}
	return writeJSON(w, http.StatusOK, out)
}

func (s *Server) acceptInvite(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[tokenInput](w, r)
	if err != nil {
		return err
	}
	info, err := s.store.AcceptInvite(r.Context(), hashToken(in.Token), currentUser(r))
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, map[string]string{"workspaceId": info.WorkspaceID})
}

func (s *Server) updateMember(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ManageWorkspace)
	if err != nil {
		return err
	}
	in, err := readJSON[struct{ Role authz.Role }](w, r)
	if err != nil {
		return err
	}
	if !in.Role.Can(authz.ViewBoard) {
		return badRequest("Vai trò không hợp lệ.")
	}
	userID := chi.URLParam(r, "userId")
	if !validID(userID) {
		return store.ErrNotFound
	}
	if err := s.store.SetRole(r.Context(), id, userID, in.Role); err != nil {
		return err
	}
	return noContent(w)
}

// removeMember chỉ đòi quyền xem ở bước đầu vì ai cũng được tự rời nhóm; quyền xóa người
// khác được kiểm tra trong giao dịch, nơi vai trò của cả hai không thể đổi giữa chừng.
func (s *Server) removeMember(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ViewBoard)
	if err != nil {
		return err
	}
	userID := chi.URLParam(r, "userId")
	if !validID(userID) {
		return store.ErrNotFound
	}
	if err := s.store.RemoveMember(r.Context(), id, currentUser(r).ID, userID); err != nil {
		return err
	}
	return noContent(w)
}

func (s *Server) deleteWorkspace(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.Workspace, authz.ManageWorkspace)
	if err != nil {
		return err
	}
	if err := s.store.DeleteWorkspace(r.Context(), id); err != nil {
		return err
	}
	return noContent(w)
}
