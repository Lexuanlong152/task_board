package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type ChecklistItem struct {
	ID   string `json:"id"`
	Text string `json:"text"`
	Done bool   `json:"done"`
}

type Comment struct {
	ID        string     `json:"id"`
	AuthorID  *string    `json:"authorId"`
	Body      string     `json:"body"`
	CreatedAt time.Time  `json:"createdAt"`
	EditedAt  *time.Time `json:"editedAt"`
}

// Person là phần công khai của một người. Người đã rời nhóm vẫn có tên ở bình luận cũ, nhưng email
// của họ thì nhóm không còn được xem.
type Person struct {
	ID         string
	Name       string
	AvatarFile *string
}

type CardDetails struct {
	Checklist   []ChecklistItem
	Comments    []Comment // mới nhất trước
	Attachments []Attachment
	People      []Person // tác giả, người được nhắc và người đăng file
}

func (s *Store) CardDetails(ctx context.Context, cardID string) (d CardDetails, err error) {
	if d.Checklist, err = many[ChecklistItem](ctx, s.pool, `SELECT id, text, done FROM checklist_items WHERE card_id = $1 ORDER BY seq`, cardID); err != nil {
		return d, err
	}
	if d.Comments, err = many[Comment](ctx, s.pool, `SELECT id, author_id::text, body, created_at, edited_at FROM comments
		WHERE card_id = $1 ORDER BY created_at DESC, id`, cardID); err != nil {
		return d, err
	}
	if d.Attachments, err = many[Attachment](ctx, s.pool, attachmentSelect+`WHERE card_id = $1 ORDER BY created_at DESC, id`, cardID); err != nil {
		return d, err
	}
	d.People, err = many[Person](ctx, s.pool, `SELECT id, name, avatar_file FROM users WHERE id IN (
			SELECT author_id FROM comments WHERE card_id = $1
			UNION SELECT m.user_id FROM comment_mentions m JOIN comments c ON c.id = m.comment_id WHERE c.card_id = $1
			UNION SELECT uploader_id FROM attachments WHERE card_id = $1)`, cardID)
	return d, err
}

func (s *Store) AddChecklistItem(ctx context.Context, boardID, cardID, actorID, text string) (item ChecklistItem, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		item, err = one[ChecklistItem](ctx, tx, `INSERT INTO checklist_items (card_id, text) VALUES ($1, $2) RETURNING id, text, done`, cardID, text)
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, boardID, &cardID, actorID, "checklist.added", map[string]any{"text": text})
	})
	return item, err
}

// UpdateChecklistItem chỉ đổi các tham số khác nil.
func (s *Store) UpdateChecklistItem(ctx context.Context, boardID, id, actorID string, text *string, done *bool) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		var cardID, before string
		var wasDone bool
		if err := tx.QueryRow(ctx, `SELECT card_id, text, done FROM checklist_items WHERE id = $1 FOR UPDATE`, id).Scan(&cardID, &before, &wasDone); err != nil {
			return notFound(err)
		}
		if _, err := tx.Exec(ctx, `UPDATE checklist_items SET text = coalesce($2, text), done = coalesce($3, done) WHERE id = $1`, id, text, done); err != nil {
			return err
		}
		if text != nil {
			before = *text
		}
		if done == nil || *done == wasDone {
			return nil
		}
		return logActivity(ctx, tx, boardID, &cardID, actorID, "checklist.toggled", map[string]any{"text": before, "done": *done})
	})
}

func (s *Store) DeleteChecklistItem(ctx context.Context, boardID, id, actorID string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		var cardID, text string
		if err := tx.QueryRow(ctx, `DELETE FROM checklist_items WHERE id = $1 RETURNING card_id, text`, id).Scan(&cardID, &text); err != nil {
			return notFound(err)
		}
		return logActivity(ctx, tx, boardID, &cardID, actorID, "checklist.deleted", map[string]any{"text": text})
	})
}

func (s *Store) AddComment(ctx context.Context, boardID, cardID, actorID, body string, mentioned []string) (comment Comment, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		comment, err = one[Comment](ctx, tx, `INSERT INTO comments (card_id, author_id, body) VALUES ($1, $2, $3)
			RETURNING id, author_id::text, body, created_at, edited_at`, cardID, actorID, body)
		if err != nil {
			return err
		}
		if err := mention(ctx, tx, comment.ID, cardID, actorID, mentioned); err != nil {
			return err
		}
		return logActivity(ctx, tx, boardID, &cardID, actorID, "comment.added", map[string]any{"commentId": comment.ID})
	})
	return comment, err
}

// EditComment chỉ cho chính tác giả sửa. Người đã được nhắc từ trước không bị báo lại.
func (s *Store) EditComment(ctx context.Context, id, actorID, body string, mentioned []string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		var cardID string
		err := tx.QueryRow(ctx, `UPDATE comments SET body = $3, edited_at = now() WHERE id = $1 AND author_id = $2 RETURNING card_id`, id, actorID, body).Scan(&cardID)
		if notFound(err) == ErrNotFound {
			return ErrForbidden
		}
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM comment_mentions WHERE comment_id = $1 AND user_id <> ALL($2::uuid[])`, id, mentioned); err != nil {
			return err
		}
		return mention(ctx, tx, id, cardID, actorID, mentioned)
	})
}

// mention ghi lại những người mới được nhắc và báo cho họ. Mã của người ngoài nhóm bị bỏ qua, nếu không
// ai cũng dò được tên người khác bằng cách nhắc một mã bất kỳ.
func mention(ctx context.Context, tx pgx.Tx, commentID, cardID, actorID string, userIDs []string) error {
	type row struct{ UserID string }
	added, err := many[row](ctx, tx, `INSERT INTO comment_mentions (comment_id, user_id)
		SELECT $1, m.user_id FROM cards c JOIN boards b ON b.id = c.board_id JOIN workspace_members m ON m.workspace_id = b.workspace_id
		WHERE c.id = $2 AND m.user_id = ANY($3::uuid[]) ON CONFLICT DO NOTHING RETURNING user_id::text`, commentID, cardID, userIDs)
	if err != nil {
		return err
	}
	for _, r := range added {
		if err := notify(ctx, tx, "mentioned", r.UserID, actorID, cardID, &commentID); err != nil {
			return err
		}
	}
	return nil
}

// DeleteComment cho tác giả xóa bình luận của mình; moderator xóa được của mọi người.
func (s *Store) DeleteComment(ctx context.Context, boardID, id, actorID string, moderator bool) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		var cardID string
		err := tx.QueryRow(ctx, `DELETE FROM comments WHERE id = $1 AND ($3 OR author_id = $2) RETURNING card_id`, id, actorID, moderator).Scan(&cardID)
		if notFound(err) == ErrNotFound {
			return ErrForbidden
		}
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, boardID, &cardID, actorID, "comment.deleted", nil)
	})
}
