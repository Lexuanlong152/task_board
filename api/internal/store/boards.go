package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// DefaultColumns là các cột có sẵn của mọi bảng mới; cột cuối là cột hoàn thành.
var DefaultColumns = []string{"Cần làm", "Đang làm", "Xong"}

type BoardInfo struct {
	ID            string     `json:"id"`
	WorkspaceID   string     `json:"workspaceId"`
	WorkspaceName string     `json:"workspaceName"`
	Name          string     `json:"name"`
	ArchivedAt    *time.Time `json:"archivedAt"`
}

type BoardColumn struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Position int64  `json:"position"`
	IsDone   bool   `json:"isDone"` // thẻ trong cột này được coi là đã xong
}

// ColumnPatch chỉ đổi các trường khác nil.
type ColumnPatch struct {
	Name     *string
	Archived *bool
	Done     *bool
}

type Label struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

func (s *Store) CreateBoard(ctx context.Context, workspaceID, actorID, name string) (id string, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `INSERT INTO boards (workspace_id, name) VALUES ($1, $2) RETURNING id`, workspaceID, name).Scan(&id); err != nil {
			return err
		}
		for i, column := range DefaultColumns {
			if _, err := tx.Exec(ctx, `INSERT INTO board_columns (board_id, name, position, is_done) VALUES ($1, $2, $3, $4)`, id, column, (i+1)*positionGap, i == len(DefaultColumns)-1); err != nil {
				return err
			}
		}
		return logActivity(ctx, tx, id, nil, actorID, "board.created", map[string]any{"name": name})
	})
	return id, err
}

func (s *Store) Board(ctx context.Context, id string) (BoardInfo, error) {
	return one[BoardInfo](ctx, s.pool, `SELECT b.id, b.workspace_id, w.name, b.name, b.archived_at
		FROM boards b JOIN workspaces w ON w.id = b.workspace_id WHERE b.id = $1`, id)
}

func (s *Store) Columns(ctx context.Context, boardID string) ([]BoardColumn, error) {
	return many[BoardColumn](ctx, s.pool, `SELECT id, name, position, is_done FROM board_columns
		WHERE board_id = $1 AND archived_at IS NULL ORDER BY position, id`, boardID)
}

func (s *Store) Labels(ctx context.Context, boardID string) ([]Label, error) {
	return many[Label](ctx, s.pool, `SELECT id, name, color FROM labels WHERE board_id = $1 ORDER BY name, id`, boardID)
}

// UpdateBoard đổi tên và/hoặc lưu trữ, khôi phục bảng; tham số nil được giữ nguyên.
func (s *Store) UpdateBoard(ctx context.Context, id, actorID string, name *string, archived *bool) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, id); err != nil {
			return err
		}
		if name != nil {
			if _, err := tx.Exec(ctx, `UPDATE boards SET name = $2 WHERE id = $1`, id, *name); err != nil {
				return err
			}
			if err := logActivity(ctx, tx, id, nil, actorID, "board.renamed", map[string]any{"name": *name}); err != nil {
				return err
			}
		}
		if archived != nil {
			if _, err := tx.Exec(ctx, `UPDATE boards SET archived_at = CASE WHEN $2 THEN coalesce(archived_at, now()) END WHERE id = $1`, id, *archived); err != nil {
				return err
			}
			return logActivity(ctx, tx, id, nil, actorID, archivedAction("board", *archived), nil)
		}
		return nil
	})
}

func archivedAction(kind string, archived bool) string {
	if archived {
		return kind + ".archived"
	}
	return kind + ".restored"
}

func columnSlots(ctx context.Context, tx pgx.Tx, boardID, exceptID string) ([]slot, error) {
	return many[slot](ctx, tx, `SELECT id, position FROM board_columns
		WHERE board_id = $1 AND archived_at IS NULL AND id::text <> $2 ORDER BY position, id`, boardID, exceptID)
}

func (s *Store) CreateColumn(ctx context.Context, boardID, actorID, name string) (col BoardColumn, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		position, err := columnEnd(ctx, tx, boardID, "")
		if err != nil {
			return err
		}
		col, err = one[BoardColumn](ctx, tx, `INSERT INTO board_columns (board_id, name, position) VALUES ($1, $2, $3)
			RETURNING id, name, position, is_done`, boardID, name, position)
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, boardID, nil, actorID, "column.created", map[string]any{"name": name})
	})
	return col, err
}

func columnEnd(ctx context.Context, tx pgx.Tx, boardID, exceptID string) (int64, error) {
	slots, err := columnSlots(ctx, tx, boardID, exceptID)
	if err != nil {
		return 0, err
	}
	return endOf(slots), nil
}

func endOf(slots []slot) int64 {
	if len(slots) == 0 {
		return positionGap
	}
	return slots[len(slots)-1].Position + positionGap
}

// UpdateColumn đổi tên, đánh dấu hoàn thành và/hoặc lưu trữ, khôi phục cột. Cột được khôi phục nằm ở cuối bảng.
func (s *Store) UpdateColumn(ctx context.Context, boardID, id, actorID string, p ColumnPatch) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		if p.Name != nil {
			if _, err := tx.Exec(ctx, `UPDATE board_columns SET name = $2 WHERE id = $1`, id, *p.Name); err != nil {
				return err
			}
			if err := logActivity(ctx, tx, boardID, nil, actorID, "column.renamed", map[string]any{"columnId": id, "name": *p.Name}); err != nil {
				return err
			}
		}
		if p.Done != nil {
			if _, err := tx.Exec(ctx, `UPDATE board_columns SET is_done = $2 WHERE id = $1`, id, *p.Done); err != nil {
				return err
			}
			if err := logActivity(ctx, tx, boardID, nil, actorID, "column.done_changed", map[string]any{"columnId": id, "done": *p.Done}); err != nil {
				return err
			}
		}
		if p.Archived == nil {
			return nil
		}
		var changed int64
		if *p.Archived {
			tag, err := tx.Exec(ctx, `UPDATE board_columns SET archived_at = now() WHERE id = $1 AND archived_at IS NULL`, id)
			if err != nil {
				return err
			}
			changed = tag.RowsAffected()
		} else {
			position, err := columnEnd(ctx, tx, boardID, id)
			if err != nil {
				return err
			}
			tag, err := tx.Exec(ctx, `UPDATE board_columns SET archived_at = NULL, position = $2 WHERE id = $1 AND archived_at IS NOT NULL`, id, position)
			if err != nil {
				return err
			}
			changed = tag.RowsAffected()
		}
		if changed == 0 {
			return nil
		}
		return logActivity(ctx, tx, boardID, nil, actorID, archivedAction("column", *p.Archived), map[string]any{"columnId": id})
	})
}

// DeleteColumn xóa vĩnh viễn một cột đã lưu trữ cùng mọi thẻ trong đó, kể cả thẻ được lưu trữ riêng.
func (s *Store) DeleteColumn(ctx context.Context, boardID, id, actorID string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		var name string
		var archived bool
		var cards int
		if err := tx.QueryRow(ctx, `SELECT name, archived_at IS NOT NULL, (SELECT count(*) FROM cards WHERE column_id = k.id)
			FROM board_columns k WHERE id = $1`, id).Scan(&name, &archived, &cards); err != nil {
			return notFound(err)
		}
		if !archived {
			return ErrNotArchived
		}
		if _, err := tx.Exec(ctx, `DELETE FROM board_columns WHERE id = $1`, id); err != nil {
			return err
		}
		// ColumnNames đọc lại tên từ dòng này cho các dòng lịch sử cũ.
		return logActivity(ctx, tx, boardID, nil, actorID, "column.deleted", map[string]any{"columnId": id, "name": name, "cards": cards})
	})
}

func (s *Store) MoveColumn(ctx context.Context, boardID, id string, afterID *string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		siblings, err := columnSlots(ctx, tx, boardID, id)
		if err != nil {
			return err
		}
		position, renumbered, err := placeAfter(siblings, afterID)
		if err != nil {
			return err
		}
		if err := savePositions(ctx, tx, "board_columns", renumbered); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE board_columns SET position = $2 WHERE id = $1 AND archived_at IS NULL`, id, position)
		if err == nil && tag.RowsAffected() == 0 {
			return ErrStale
		}
		return err
	})
}

func (s *Store) CreateLabel(ctx context.Context, boardID, name, color string) (Label, error) {
	return one[Label](ctx, s.pool, `INSERT INTO labels (board_id, name, color) VALUES ($1, $2, $3) RETURNING id, name, color`, boardID, name, color)
}

func (s *Store) UpdateLabel(ctx context.Context, id, name, color string) (Label, error) {
	return one[Label](ctx, s.pool, `UPDATE labels SET name = $2, color = $3 WHERE id = $1 RETURNING id, name, color`, id, name, color)
}

func (s *Store) DeleteLabel(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM labels WHERE id = $1`, id)
	return err
}

type ArchivedColumn struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	ArchivedAt time.Time `json:"archivedAt"`
	CardCount  int       `json:"cardCount"`
}

type ArchivedCard struct {
	ID             string    `json:"id"`
	Title          string    `json:"title"`
	ArchivedAt     time.Time `json:"archivedAt"`
	ColumnID       string    `json:"columnId"`
	ColumnName     string    `json:"columnName"`
	ColumnArchived bool      `json:"columnArchived"`
}

func (s *Store) Archived(ctx context.Context, boardID string) ([]ArchivedColumn, []ArchivedCard, error) {
	columns, err := many[ArchivedColumn](ctx, s.pool, `SELECT k.id, k.name, k.archived_at,
			(SELECT count(*) FROM cards c WHERE c.column_id = k.id AND c.archived_at IS NULL)
		FROM board_columns k WHERE k.board_id = $1 AND k.archived_at IS NOT NULL ORDER BY k.archived_at DESC`, boardID)
	if err != nil {
		return nil, nil, err
	}
	cards, err := many[ArchivedCard](ctx, s.pool, `SELECT c.id, c.title, c.archived_at, k.id, k.name, k.archived_at IS NOT NULL
		FROM cards c JOIN board_columns k ON k.id = c.column_id
		WHERE c.board_id = $1 AND c.archived_at IS NOT NULL ORDER BY c.archived_at DESC`, boardID)
	return columns, cards, err
}
