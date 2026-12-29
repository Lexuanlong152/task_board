package store

import (
	"context"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

type Card struct {
	ID          string    `json:"id"`
	BoardID     string    `json:"boardId"`
	ColumnID    string    `json:"columnId"`
	Title       string    `json:"title"`
	Description string    `json:"description"`
	AssigneeID  *string   `json:"assigneeId"`
	DueDate     *string   `json:"dueDate"` // YYYY-MM-DD, không có múi giờ
	Priority    string    `json:"priority"`
	Position    int64     `json:"position"`
	Version     int       `json:"version"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
	LabelIDs    []string  `json:"labelIds"`

	ChecklistDone   int `json:"checklistDone"`
	ChecklistTotal  int `json:"checklistTotal"`
	CommentCount    int `json:"commentCount"`
	AttachmentCount int `json:"attachmentCount"`
}

const cardSelect = `SELECT c.id, c.board_id, c.column_id, c.title, c.description, c.assignee_id::text,
		to_char(c.due_date, 'YYYY-MM-DD'), c.priority, c.position, c.version, c.created_at, c.updated_at,
		ARRAY(SELECT l.label_id::text FROM card_labels l WHERE l.card_id = c.id ORDER BY 1),
		(SELECT count(*) FROM checklist_items i WHERE i.card_id = c.id AND i.done),
		(SELECT count(*) FROM checklist_items i WHERE i.card_id = c.id),
		(SELECT count(*) FROM comments m WHERE m.card_id = c.id),
		(SELECT count(*) FROM attachments a WHERE a.card_id = c.id)
	FROM cards c `

func (s *Store) Cards(ctx context.Context, boardID string) ([]Card, error) {
	return many[Card](ctx, s.pool, cardSelect+`JOIN board_columns k ON k.id = c.column_id
		WHERE c.board_id = $1 AND c.archived_at IS NULL AND k.archived_at IS NULL ORDER BY c.position, c.id`, boardID)
}

func cardByID(ctx context.Context, q querier, id string) (Card, error) {
	return one[Card](ctx, q, cardSelect+`WHERE c.id = $1`, id)
}

func cardSlots(ctx context.Context, tx pgx.Tx, columnID, exceptID string) ([]slot, error) {
	return many[slot](ctx, tx, `SELECT id, position FROM cards
		WHERE column_id = $1 AND archived_at IS NULL AND id::text <> $2 ORDER BY position, id`, columnID, exceptID)
}

func (s *Store) CreateCard(ctx context.Context, boardID, columnID, actorID, title string) (card Card, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		if err := requireActiveColumn(ctx, tx, boardID, columnID); err != nil {
			return err
		}
		slots, err := cardSlots(ctx, tx, columnID, "")
		if err != nil {
			return err
		}
		var id string
		err = tx.QueryRow(ctx, `INSERT INTO cards (board_id, column_id, title, position) VALUES ($1, $2, $3, $4) RETURNING id`,
			boardID, columnID, title, endOf(slots)).Scan(&id)
		if err != nil {
			return err
		}
		if err := logActivity(ctx, tx, boardID, &id, actorID, "card.created", map[string]any{"title": title, "columnId": columnID}); err != nil {
			return err
		}
		card, err = cardByID(ctx, tx, id)
		return err
	})
	return card, err
}

func requireActiveColumn(ctx context.Context, tx pgx.Tx, boardID, columnID string) error {
	var archived bool
	err := tx.QueryRow(ctx, `SELECT archived_at IS NOT NULL FROM board_columns WHERE id = $1 AND board_id = $2`, columnID, boardID).Scan(&archived)
	if notFound(err) == ErrNotFound {
		return ErrStale
	}
	if err == nil && archived {
		return ErrColumnArchived
	}
	return err
}

// CardPatch chỉ chứa các trường cần đổi. Assignee và DueDate dùng con trỏ kép để phân
// biệt "không đổi" (nil) với "xóa giá trị" (trỏ tới nil).
type CardPatch struct {
	Version     int
	Title       *string
	Description *string
	AssigneeID  **string
	DueDate     **string
	Priority    *string
	LabelIDs    *[]string
}

// UpdateCard sửa nội dung thẻ nếu Version khớp; nếu không trả về ConflictError kèm bản
// mới nhất. Di chuyển thẻ không đổi version nên không làm hỏng việc đang sửa của người khác.
func (s *Store) UpdateCard(ctx context.Context, workspaceID, id, actorID string, p CardPatch) (card Card, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT id FROM cards WHERE id = $1 FOR UPDATE`, id).Scan(new(string)); err != nil {
			return notFound(err)
		}
		card, err = cardByID(ctx, tx, id)
		if err != nil {
			return err
		}
		if card.Version != p.Version {
			return ConflictError{Current: card}
		}

		changed, assignee := []string{}, card.AssigneeID
		if p.Title != nil {
			card.Title = *p.Title
			changed = append(changed, "title")
		}
		if p.Description != nil {
			card.Description = *p.Description
			changed = append(changed, "description")
		}
		if p.Priority != nil {
			card.Priority = *p.Priority
			changed = append(changed, "priority")
		}
		if p.DueDate != nil {
			card.DueDate = *p.DueDate
			changed = append(changed, "dueDate")
		}
		if p.AssigneeID != nil {
			card.AssigneeID = *p.AssigneeID
			changed = append(changed, "assigneeId")
			if card.AssigneeID != nil {
				var ok bool
				if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2)`,
					workspaceID, *card.AssigneeID).Scan(&ok); err != nil {
					return err
				}
				if !ok {
					return ErrNotMember
				}
			}
		}
		if p.LabelIDs != nil {
			changed = append(changed, "labelIds")
			if err := replaceLabels(ctx, tx, card, *p.LabelIDs); err != nil {
				return err
			}
		}
		if len(changed) == 0 {
			return nil
		}

		if _, err := tx.Exec(ctx, `UPDATE cards SET title = $2, description = $3, assignee_id = $4, due_date = $5::text::date,
			priority = $6, version = version + 1, updated_at = now() WHERE id = $1`,
			id, card.Title, card.Description, card.AssigneeID, card.DueDate, card.Priority); err != nil {
			return err
		}
		if err := notifyAssignee(ctx, tx, id, actorID, assignee, card.AssigneeID); err != nil {
			return err
		}
		if err := logActivity(ctx, tx, card.BoardID, &id, actorID, "card.updated", map[string]any{"fields": changed}); err != nil {
			return err
		}
		card, err = cardByID(ctx, tx, id)
		return err
	})
	return card, err
}

func replaceLabels(ctx context.Context, tx pgx.Tx, card Card, labelIDs []string) error {
	ids := slices.Clone(labelIDs)
	slices.Sort(ids)
	ids = slices.Compact(ids)
	if _, err := tx.Exec(ctx, `DELETE FROM card_labels WHERE card_id = $1`, card.ID); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `INSERT INTO card_labels (card_id, label_id)
		SELECT $1, id FROM labels WHERE board_id = $2 AND id = ANY($3::uuid[])`, card.ID, card.BoardID, ids)
	if err == nil && tag.RowsAffected() != int64(len(ids)) {
		return ErrUnknownLabel
	}
	return err
}

// MoveCard đặt thẻ ngay sau afterID trong cột đích (nil = đầu cột).
func (s *Store) MoveCard(ctx context.Context, boardID, id, actorID, columnID string, afterID *string) (card Card, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		if err := requireActiveColumn(ctx, tx, boardID, columnID); err != nil {
			return err
		}
		var fromColumn string
		var archived bool
		if err := tx.QueryRow(ctx, `SELECT column_id, archived_at IS NOT NULL FROM cards WHERE id = $1`, id).Scan(&fromColumn, &archived); err != nil {
			return notFound(err)
		}
		if archived {
			return ErrStale
		}
		siblings, err := cardSlots(ctx, tx, columnID, id)
		if err != nil {
			return err
		}
		position, renumbered, err := placeAfter(siblings, afterID)
		if err != nil {
			return err
		}
		if err := savePositions(ctx, tx, "cards", renumbered); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE cards SET column_id = $2, position = $3, updated_at = now() WHERE id = $1`, id, columnID, position); err != nil {
			return err
		}
		if fromColumn != columnID {
			if err := logActivity(ctx, tx, boardID, &id, actorID, "card.moved", map[string]any{"from": fromColumn, "to": columnID}); err != nil {
				return err
			}
		}
		card, err = cardByID(ctx, tx, id)
		return err
	})
	return card, err
}

// SetCardArchived lưu trữ hoặc khôi phục thẻ. Thẻ được khôi phục nằm ở cuối cột cũ.
func (s *Store) SetCardArchived(ctx context.Context, boardID, id, actorID string, archived bool) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if err := lockBoard(ctx, tx, boardID); err != nil {
			return err
		}
		card, err := cardByID(ctx, tx, id)
		if err != nil {
			return err
		}
		sql, args := `UPDATE cards SET archived_at = now() WHERE id = $1 AND archived_at IS NULL`, []any{id}
		if !archived {
			if err := requireActiveColumn(ctx, tx, boardID, card.ColumnID); err != nil {
				return err
			}
			slots, err := cardSlots(ctx, tx, card.ColumnID, id)
			if err != nil {
				return err
			}
			sql, args = `UPDATE cards SET archived_at = NULL, position = $2 WHERE id = $1 AND archived_at IS NOT NULL`, []any{id, endOf(slots)}
		}
		tag, err := tx.Exec(ctx, sql, args...)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		return logActivity(ctx, tx, boardID, &id, actorID, archivedAction("card", archived), nil)
	})
}
