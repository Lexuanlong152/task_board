// Package store chứa toàn bộ truy vấn SQL và các quy tắc cần giao dịch.
package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"taskboard/api/internal/authz"
)

var (
	ErrNotFound       = errors.New("not found")
	ErrEmailTaken     = errors.New("email belongs to another account")
	ErrStale          = errors.New("board changed since the client loaded it")
	ErrColumnArchived = errors.New("column is archived")
	ErrNotArchived    = errors.New("only archived items can be deleted")
	ErrNotMember      = errors.New("assignee is not a workspace member")
	ErrUnknownLabel   = errors.New("label does not belong to the board")
	ErrInvalidInvite  = errors.New("invalid or expired invite")
	ErrInviteEmail    = errors.New("invite was sent to another email")
	ErrAlreadyMember  = errors.New("already a workspace member")
	ErrLastOwner      = errors.New("workspace needs at least one owner")
	ErrTooManyFiles   = errors.New("card has too many attachments")
	ErrForbidden      = errors.New("role does not allow this action")
)

// ConflictError báo thẻ đã bị người khác sửa; Current là bản mới nhất.
type ConflictError struct{ Current Card }

func (ConflictError) Error() string { return "card version conflict" }

type Store struct{ pool *pgxpool.Pool }

func New(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func (s *Store) tx(ctx context.Context, fn func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, s.pool, fn)
}

// querier cho phép dùng chung truy vấn trong và ngoài giao dịch.
type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func one[T any](ctx context.Context, q querier, sql string, args ...any) (T, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		var zero T
		return zero, err
	}
	v, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[T])
	return v, notFound(err)
}

// many luôn trả về slice khác nil để JSON là [] thay vì null.
func many[T any](ctx context.Context, q querier, sql string, args ...any) ([]T, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[T])
}

func notFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func isUniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

// Access mô tả quyền của một người dùng với tài nguyên họ đang gọi tới.
type Access struct {
	WorkspaceID   string
	BoardID       string // rỗng khi tài nguyên là nhóm
	Role          authz.Role
	BoardArchived bool
}

type Resource string

const (
	Workspace Resource = "workspace"
	Board     Resource = "board"
	Column    Resource = "column"
	CardRes   Resource = "card"
	LabelRes  Resource = "label"

	ChecklistRes  Resource = "checklist item"
	CommentRes    Resource = "comment"
	AttachmentRes Resource = "attachment"
)

const boardAccess = `SELECT b.workspace_id, b.id::text, m.role, b.archived_at IS NOT NULL
	FROM boards b JOIN workspace_members m ON m.workspace_id = b.workspace_id AND m.user_id = $2 `

var accessQueries = map[Resource]string{
	Workspace: `SELECT workspace_id, '', role, false FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
	Board:     boardAccess + `WHERE b.id = $1`,
	Column:    boardAccess + `JOIN board_columns x ON x.board_id = b.id WHERE x.id = $1`,
	CardRes:   boardAccess + `JOIN cards x ON x.board_id = b.id WHERE x.id = $1`,
	LabelRes:  boardAccess + `JOIN labels x ON x.board_id = b.id WHERE x.id = $1`,

	ChecklistRes:  boardAccess + `JOIN cards c ON c.board_id = b.id JOIN checklist_items x ON x.card_id = c.id WHERE x.id = $1`,
	CommentRes:    boardAccess + `JOIN cards c ON c.board_id = b.id JOIN comments x ON x.card_id = c.id WHERE x.id = $1`,
	AttachmentRes: boardAccess + `JOIN cards c ON c.board_id = b.id JOIN attachments x ON x.card_id = c.id WHERE x.id = $1`,
}

// Access trả về ErrNotFound cả khi tài nguyên tồn tại nhưng người dùng không thuộc nhóm,
// để không lộ sự tồn tại của nó.
func (s *Store) Access(ctx context.Context, userID string, kind Resource, id string) (Access, error) {
	return one[Access](ctx, s.pool, accessQueries[kind], id, userID)
}

// lockBoard xếp hàng các thay đổi thứ tự trong cùng một bảng. Khóa một dòng duy nhất
// nên hai người kéo thẻ cùng lúc không thể gây deadlock hay trùng vị trí.
func lockBoard(ctx context.Context, tx pgx.Tx, boardID string) error {
	var id string
	return notFound(tx.QueryRow(ctx, `SELECT id FROM boards WHERE id = $1 FOR NO KEY UPDATE`, boardID).Scan(&id))
}

func logActivity(ctx context.Context, tx pgx.Tx, boardID string, cardID *string, actorID, action string, data map[string]any) error {
	if data == nil {
		data = map[string]any{}
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO activity_logs (board_id, card_id, actor_id, action, data) VALUES ($1, $2, $3, $4, $5)`,
		boardID, cardID, actorID, action, raw)
	return err
}
