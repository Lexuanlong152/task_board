package store

import (
	"context"
	"time"
)

// BoardLink là một bảng trong thanh bên, kèm lối tắt riêng của người xem.
type BoardLink struct {
	ID            string     `json:"id"`
	Name          string     `json:"name"`
	WorkspaceID   string     `json:"workspaceId"`
	WorkspaceName string     `json:"workspaceName"`
	Starred       bool       `json:"starred"`
	OpenedAt      *time.Time `json:"openedAt"`
}

// BoardLinks trả về mọi bảng đang dùng mà người dùng xem được, theo thứ tự tạo.
func (s *Store) BoardLinks(ctx context.Context, userID string) ([]BoardLink, error) {
	return many[BoardLink](ctx, s.pool, `SELECT b.id, b.name, w.id, w.name, coalesce(x.starred, false), x.opened_at
		FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id JOIN boards b ON b.workspace_id = w.id
			LEFT JOIN board_shortcuts x ON x.board_id = b.id AND x.user_id = m.user_id
		WHERE m.user_id = $1 AND b.archived_at IS NULL ORDER BY w.created_at, b.created_at, b.id`, userID)
}

func (s *Store) StarBoard(ctx context.Context, userID, boardID string, starred bool) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO board_shortcuts (user_id, board_id, starred) VALUES ($1, $2, $3)
		ON CONFLICT (user_id, board_id) DO UPDATE SET starred = EXCLUDED.starred`, userID, boardID, starred)
	return err
}

func (s *Store) OpenedBoard(ctx context.Context, userID, boardID string) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO board_shortcuts (user_id, board_id, opened_at) VALUES ($1, $2, now())
		ON CONFLICT (user_id, board_id) DO UPDATE SET opened_at = EXCLUDED.opened_at`, userID, boardID)
	return err
}

// MyCard là một thẻ ở trang "Dành cho bạn", đủ để hiện mà không cần tải cả bảng.
type MyCard struct {
	ID            string     `json:"id"`
	Title         string     `json:"title"`
	BoardID       string     `json:"boardId"`
	BoardName     string     `json:"boardName"`
	WorkspaceName string     `json:"workspaceName"`
	ColumnName    string     `json:"columnName"`
	ColumnFirst   bool       `json:"columnFirst"`
	ColumnDone    bool       `json:"columnDone"`
	DueDate       *string    `json:"dueDate"`
	Priority      string     `json:"priority"`
	WorkedAt      *time.Time `json:"workedAt"` // chỉ có ở danh sách vừa làm
}

// MyCardsLimit là số thẻ tối đa trong mỗi danh sách của trang "Dành cho bạn".
const MyCardsLimit = 100

// Thẻ, cột và bảng đã lưu trữ bị bỏ qua vì không mở ra được. $1 là người dùng, $2 là giới hạn.
const myCards = `SELECT c.id, c.title, b.id, b.name, w.name, k.name,
		NOT EXISTS (SELECT FROM board_columns p WHERE p.board_id = b.id AND p.archived_at IS NULL AND (p.position, p.id) < (k.position, k.id)),
		k.is_done, to_char(c.due_date, 'YYYY-MM-DD'), c.priority, mine.worked_at
	FROM mine JOIN cards c ON c.id = mine.id JOIN board_columns k ON k.id = c.column_id JOIN boards b ON b.id = c.board_id
		JOIN workspaces w ON w.id = b.workspace_id JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = $1
	WHERE c.archived_at IS NULL AND k.archived_at IS NULL AND b.archived_at IS NULL `

// AssignedCards là các thẻ chưa xong đang giao cho người dùng, hạn gần đứng trước.
func (s *Store) AssignedCards(ctx context.Context, userID string) ([]MyCard, error) {
	return many[MyCard](ctx, s.pool, `WITH mine AS (
			SELECT id, NULL::timestamptz AS worked_at FROM cards WHERE assignee_id = $1 AND archived_at IS NULL)
		`+myCards+`AND NOT k.is_done
		ORDER BY c.due_date NULLS LAST, array_position(ARRAY['urgent', 'high', 'medium', 'low', 'none'], c.priority), c.updated_at DESC, c.id
		LIMIT $2`, userID, MyCardsLimit)
}

// WorkedCards là các thẻ người dùng vừa động tới. Chỉ xét 500 dòng lịch sử cuối để luôn nhanh.
func (s *Store) WorkedCards(ctx context.Context, userID string) ([]MyCard, error) {
	return many[MyCard](ctx, s.pool, `WITH mine AS (
			SELECT card_id AS id, max(created_at) AS worked_at
			FROM (SELECT card_id, created_at FROM activity_logs WHERE actor_id = $1 ORDER BY id DESC LIMIT 500) l
			WHERE card_id IS NOT NULL GROUP BY card_id)
		`+myCards+`ORDER BY mine.worked_at DESC, c.id LIMIT $2`, userID, MyCardsLimit)
}
