package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"taskboard/api/internal/authz"
)

type Invite struct {
	ID          string     `json:"id"`
	Email       *string    `json:"email"` // null là link mời
	Role        authz.Role `json:"role"`
	InviterName string     `json:"inviterName"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	EmailStatus *string    `json:"emailStatus"` // pending, retrying, sent, failed; null khi không có thư
}

type NewInvite struct {
	WorkspaceID string
	ActorID     string
	Email       *string
	Role        authz.Role
	TokenHash   []byte
	ExpiresAt   time.Time
	// Thư mời, chỉ dùng khi có Email.
	MailSubject, MailBody string
}

// InviteInfo là phần người cầm link được xem trước khi tham gia.
type InviteInfo struct {
	WorkspaceID   string     `json:"workspaceId"`
	WorkspaceName string     `json:"workspaceName"`
	InviterName   string     `json:"inviterName"`
	Email         *string    `json:"email"`
	Role          authz.Role `json:"role"`
	ExpiresAt     time.Time  `json:"expiresAt"`
}

const inviteSelect = `SELECT i.id, i.email, i.role, u.name, i.expires_at,
		CASE WHEN j.status = 'pending' AND j.last_error IS NOT NULL THEN 'retrying' ELSE j.status END
	FROM invites i JOIN users u ON u.id = i.created_by LEFT JOIN email_jobs j ON j.invite_id = i.id `

func (s *Store) Invites(ctx context.Context, workspaceID string) ([]Invite, error) {
	return many[Invite](ctx, s.pool, inviteSelect+`WHERE i.workspace_id = $1 AND i.expires_at > now() ORDER BY i.created_at DESC`, workspaceID)
}

// lockWorkspace xếp hàng các thay đổi về thành viên, để hai chủ nhóm không thể cùng lúc
// hạ vai trò của nhau và khiến nhóm không còn chủ.
func lockWorkspace(ctx context.Context, tx pgx.Tx, id string) error {
	return notFound(tx.QueryRow(ctx, `SELECT id FROM workspaces WHERE id = $1 FOR NO KEY UPDATE`, id).Scan(new(string)))
}

func memberRole(ctx context.Context, tx pgx.Tx, workspaceID, userID string) (role authz.Role, err error) {
	err = tx.QueryRow(ctx, `SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, workspaceID, userID).Scan(&role)
	return role, notFound(err)
}

// CreateInvite tạo lời mời và xếp thư mời vào hàng đợi trong cùng giao dịch. Mời lại cùng một email
// sẽ thay lời mời cũ, kể cả thư chưa gửi của nó.
func (s *Store) CreateInvite(ctx context.Context, in NewInvite) (invite Invite, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockWorkspace(ctx, tx, in.WorkspaceID); err != nil {
			return err
		}
		// Kiểm tra lại sau khi khóa: người mời có thể vừa bị xóa khỏi nhóm hoặc hạ vai trò.
		actor, err := memberRole(ctx, tx, in.WorkspaceID, in.ActorID)
		if err != nil {
			return err
		}
		if !actor.CanInvite(in.Role) {
			return ErrForbidden
		}
		if in.Email != nil {
			var member bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspace_members m JOIN users u ON u.id = m.user_id
				WHERE m.workspace_id = $1 AND u.email = $2)`, in.WorkspaceID, *in.Email).Scan(&member); err != nil {
				return err
			}
			if member {
				return ErrAlreadyMember
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM invites WHERE workspace_id = $1 AND (expires_at <= now() OR email = $2)`, in.WorkspaceID, in.Email); err != nil {
			return err
		}
		var id string
		if err := tx.QueryRow(ctx, `INSERT INTO invites (workspace_id, token_hash, email, role, created_by, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
			in.WorkspaceID, in.TokenHash, in.Email, in.Role, in.ActorID, in.ExpiresAt).Scan(&id); err != nil {
			return err
		}
		if in.Email != nil {
			if err := enqueueInviteEmail(ctx, tx, id, *in.Email, in.MailSubject, in.MailBody); err != nil {
				return err
			}
		}
		invite, err = one[Invite](ctx, tx, inviteSelect+`WHERE i.id = $1`, id)
		return err
	})
	return invite, err
}

func (s *Store) DeleteInvite(ctx context.Context, workspaceID, id string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM invites WHERE workspace_id = $1 AND id = $2`, workspaceID, id)
	return err
}

func (s *Store) InviteByToken(ctx context.Context, tokenHash []byte) (InviteInfo, error) {
	return inviteByToken(ctx, s.pool, tokenHash, "")
}

func inviteByToken(ctx context.Context, q querier, tokenHash []byte, lock string) (InviteInfo, error) {
	info, err := one[InviteInfo](ctx, q, `SELECT w.id, w.name, u.name, i.email, i.role, i.expires_at
		FROM invites i JOIN workspaces w ON w.id = i.workspace_id JOIN users u ON u.id = i.created_by
		WHERE i.token_hash = $1 AND i.expires_at > now() `+lock, tokenHash)
	if err == ErrNotFound {
		err = ErrInvalidInvite
	}
	return info, err
}

// AcceptInvite thêm người dùng vào nhóm. Ai đã ở trong nhóm thì giữ nguyên vai trò cũ, để
// một link mời không thể vô tình nâng hoặc hạ quyền.
func (s *Store) AcceptInvite(ctx context.Context, tokenHash []byte, user User) (info InviteInfo, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		info, err = inviteByToken(ctx, tx, tokenHash, `FOR UPDATE OF i`)
		if err != nil {
			return err
		}
		if info.Email != nil && *info.Email != user.Email {
			return ErrInviteEmail
		}
		if _, err := tx.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)
			ON CONFLICT DO NOTHING`, info.WorkspaceID, user.ID, info.Role); err != nil {
			return err
		}
		if info.Email != nil {
			_, err = tx.Exec(ctx, `DELETE FROM invites WHERE token_hash = $1`, tokenHash)
		}
		return err
	})
	return info, err
}

func (s *Store) IsMember(ctx context.Context, workspaceID, userID string) (ok bool, err error) {
	err = s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2)`, workspaceID, userID).Scan(&ok)
	return ok, err
}

func requireOtherOwner(ctx context.Context, tx pgx.Tx, workspaceID, userID string) error {
	var ok bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id <> $2 AND role = $3)`,
		workspaceID, userID, authz.Owner).Scan(&ok)
	if err == nil && !ok {
		return ErrLastOwner
	}
	return err
}

// dropInvites hủy các lời mời mà người này không còn quyền tạo.
func dropInvites(ctx context.Context, tx pgx.Tx, workspaceID, userID string, role authz.Role) error {
	for _, invited := range []authz.Role{authz.Admin, authz.Member, authz.Viewer} {
		if role.CanInvite(invited) {
			continue
		}
		if _, err := tx.Exec(ctx, `DELETE FROM invites WHERE workspace_id = $1 AND created_by = $2 AND role = $3`, workspaceID, userID, invited); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) SetRole(ctx context.Context, workspaceID, userID string, role authz.Role) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockWorkspace(ctx, tx, workspaceID); err != nil {
			return err
		}
		current, err := memberRole(ctx, tx, workspaceID, userID)
		if err != nil {
			return err
		}
		if current == authz.Owner && role != authz.Owner {
			if err := requireOtherOwner(ctx, tx, workspaceID, userID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2`, workspaceID, userID, role); err != nil {
			return err
		}
		return dropInvites(ctx, tx, workspaceID, userID, role)
	})
}

// RemoveMember xóa thành viên, hoặc rời nhóm khi actorID trùng userID. Thẻ đang giao cho
// người đó trở về "chưa giao".
func (s *Store) RemoveMember(ctx context.Context, workspaceID, actorID, userID string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockWorkspace(ctx, tx, workspaceID); err != nil {
			return err
		}
		actor, err := memberRole(ctx, tx, workspaceID, actorID)
		if err != nil {
			return err
		}
		target, err := memberRole(ctx, tx, workspaceID, userID)
		if err != nil {
			return err
		}
		if actorID != userID && !actor.CanRemove(target) {
			return ErrForbidden
		}
		if target == authz.Owner {
			if err := requireOtherOwner(ctx, tx, workspaceID, userID); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`, workspaceID, userID); err != nil {
			return err
		}
		if err := dropInvites(ctx, tx, workspaceID, userID, ""); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `WITH freed AS (
				UPDATE cards c SET assignee_id = NULL, version = c.version + 1, updated_at = now()
				FROM boards b WHERE b.id = c.board_id AND b.workspace_id = $1 AND c.assignee_id = $2
				RETURNING c.id, c.board_id)
			INSERT INTO activity_logs (board_id, card_id, actor_id, action, data)
			SELECT board_id, id, $3, 'card.updated', jsonb_build_object('changes', jsonb_build_object('assigneeId',
				jsonb_build_object('from', $2::uuid, 'to', NULL))) FROM freed`, workspaceID, userID, actorID)
		return err
	})
}

// DeleteWorkspace xóa hẳn nhóm cùng mọi bảng và thẻ.
func (s *Store) DeleteWorkspace(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, id)
	return err
}
