package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"taskboard/api/internal/authz"
)

type WorkspaceSummary struct {
	ID          string     `json:"id"`
	Name        string     `json:"name"`
	Role        authz.Role `json:"role"`
	MemberCount int        `json:"memberCount"`
	BoardCount  int        `json:"boardCount"`
}

type MemberRow struct {
	User
	Role authz.Role
}

type BoardSummary struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	ArchivedAt *time.Time `json:"archivedAt"`
	CardCount  int        `json:"cardCount"`
}

const workspaceSummary = `SELECT w.id, w.name, m.role,
		(SELECT count(*) FROM workspace_members WHERE workspace_id = w.id),
		(SELECT count(*) FROM boards WHERE workspace_id = w.id AND archived_at IS NULL)
	FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id
	WHERE m.user_id = $1 `

// CreateWorkspace tạo nhóm và đặt người tạo làm chủ nhóm.
func (s *Store) CreateWorkspace(ctx context.Context, userID, name string) (ws WorkspaceSummary, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		var id string
		if err := tx.QueryRow(ctx, `INSERT INTO workspaces (name) VALUES ($1) RETURNING id`, name).Scan(&id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, id, userID, authz.Owner); err != nil {
			return err
		}
		ws, err = one[WorkspaceSummary](ctx, tx, workspaceSummary+`AND w.id = $2`, userID, id)
		return err
	})
	return ws, err
}

func (s *Store) Workspaces(ctx context.Context, userID string) ([]WorkspaceSummary, error) {
	return many[WorkspaceSummary](ctx, s.pool, workspaceSummary+`ORDER BY w.created_at`, userID)
}

func (s *Store) WorkspaceFor(ctx context.Context, userID, id string) (WorkspaceSummary, error) {
	return one[WorkspaceSummary](ctx, s.pool, workspaceSummary+`AND w.id = $2`, userID, id)
}

func (s *Store) Members(ctx context.Context, workspaceID string) ([]MemberRow, error) {
	return many[MemberRow](ctx, s.pool, `SELECT `+userColumns+`, m.role FROM workspace_members m
		JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 ORDER BY m.joined_at, u.name`, workspaceID)
}

// AddMember thêm thẳng thành viên, dùng cho dữ liệu mẫu và test. Người dùng thật đi qua AcceptInvite.
func (s *Store) AddMember(ctx context.Context, workspaceID, userID string, role authz.Role) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)`, workspaceID, userID, role)
	return err
}

func (s *Store) Boards(ctx context.Context, workspaceID string) ([]BoardSummary, error) {
	return many[BoardSummary](ctx, s.pool, `SELECT b.id, b.name, b.archived_at,
			(SELECT count(*) FROM cards c JOIN board_columns k ON k.id = c.column_id
			 WHERE c.board_id = b.id AND c.archived_at IS NULL AND k.archived_at IS NULL)
		FROM boards b WHERE b.workspace_id = $1 ORDER BY b.created_at`, workspaceID)
}
