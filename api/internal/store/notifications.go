package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type Notification struct {
	ID          string     `json:"id"`
	Kind        string     `json:"kind"` // assigned, mentioned, due_soon
	ActorName   *string    `json:"actorName"`
	BoardID     string     `json:"boardId"`
	BoardName   string     `json:"boardName"`
	CardID      string     `json:"cardId"`
	CardTitle   string     `json:"cardTitle"`
	DueDate     *string    `json:"dueDate"`
	CreatedAt   time.Time  `json:"createdAt"`
	ReadAt      *time.Time `json:"readAt"`
	UnreadTotal int        `json:"-"`
}

// Lời nhắc hạn chót hết đúng khi thẻ đổi hạn hoặc đổi người, nên không hiện nữa.
const notificationFrom = ` FROM notifications n JOIN cards c ON c.id = n.card_id JOIN boards b ON b.id = c.board_id
	LEFT JOIN users a ON a.id = n.actor_id
	WHERE (n.kind <> 'due_soon' OR (c.due_date = n.due_date AND c.assignee_id = n.user_id)) `

const notificationSelect = `SELECT n.id, n.kind, a.name, b.id, b.name, c.id, c.title, to_char(n.due_date, 'YYYY-MM-DD'), n.created_at, n.read_at,
	count(*) FILTER (WHERE n.read_at IS NULL) OVER ()` + notificationFrom

// Notifications trả về 30 thông báo mới nhất và tổng số chưa đọc.
func (s *Store) Notifications(ctx context.Context, userID string) (list []Notification, unread int, err error) {
	list, err = many[Notification](ctx, s.pool, notificationSelect+`AND n.user_id = $1 ORDER BY n.created_at DESC, n.id LIMIT 30`, userID)
	if len(list) > 0 {
		unread = list[0].UnreadTotal
	}
	return list, unread, err
}

// ReadNotifications đánh dấu đã đọc một thông báo, hoặc tất cả khi id là nil.
func (s *Store) ReadNotifications(ctx context.Context, userID string, id *string) error {
	_, err := s.pool.Exec(ctx, `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid IS NULL OR id = $2)`, userID, id)
	return err
}

// notify tạo thông báo cho một thành viên, trừ khi họ tự làm việc đó. FOR KEY SHARE đợi việc xóa thành
// viên đang dở, nên người vừa rời nhóm thì bị bỏ qua thay vì làm hỏng cả giao dịch.
func notify(ctx context.Context, tx pgx.Tx, kind, userID, actorID, cardID string, commentID *string) error {
	if userID == actorID {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO notifications (workspace_id, user_id, kind, actor_id, card_id, comment_id)
		SELECT m.workspace_id, m.user_id, $1, $2, c.id, $5
		FROM cards c JOIN boards b ON b.id = c.board_id JOIN workspace_members m ON m.workspace_id = b.workspace_id
		WHERE c.id = $3 AND m.user_id = $4 FOR KEY SHARE OF m`, kind, actorID, cardID, userID, commentID)
	return err
}

// notifyAssignee báo cho người vừa được giao thẻ và rút lại thông báo mà người cũ chưa kịp đọc.
func notifyAssignee(ctx context.Context, tx pgx.Tx, cardID, actorID string, before, after *string) error {
	if before == after || before != nil && after != nil && *before == *after {
		return nil
	}
	if before != nil {
		if _, err := tx.Exec(ctx, `DELETE FROM notifications WHERE card_id = $1 AND user_id = $2 AND kind = 'assigned' AND read_at IS NULL`, cardID, *before); err != nil {
			return err
		}
	}
	if after == nil {
		return nil
	}
	return notify(ctx, tx, "assigned", *after, actorID, cardID, nil)
}

// RemindDue tạo lời nhắc cho các thẻ chưa xong, đến hạn vào ngày today hoặc hôm sau.
func (s *Store) RemindDue(ctx context.Context, today string) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO notifications (workspace_id, user_id, kind, card_id, due_date)
		SELECT m.workspace_id, m.user_id, 'due_soon', c.id, c.due_date
		FROM cards c JOIN board_columns k ON k.id = c.column_id JOIN boards b ON b.id = c.board_id
			JOIN workspace_members m ON m.workspace_id = b.workspace_id AND m.user_id = c.assignee_id
		WHERE c.due_date BETWEEN $1::text::date AND $1::text::date + 1 AND c.archived_at IS NULL
			AND k.archived_at IS NULL AND NOT k.is_done AND b.archived_at IS NULL
		FOR KEY SHARE OF m ON CONFLICT DO NOTHING`, today)
	return err
}

// EmailNotifications xếp vào hàng đợi mỗi người một thư gộp các thông báo chưa đọc sau khoảng wait. Đọc
// trong ứng dụng trước đó thì không có thư. Chỉ gửi cho người đã đăng nhập bằng Google, vì chỉ email của
// họ là đã được xác minh.
func (s *Store) EmailNotifications(ctx context.Context, wait time.Duration, write func([]Notification) (subject, body string)) error {
	type user struct{ ID, Email string }
	users, err := many[user](ctx, s.pool, `SELECT u.id, u.email FROM users u WHERE u.email_notifications AND u.google_sub IS NOT NULL AND EXISTS (
			SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.read_at IS NULL AND n.emailed_at IS NULL
				AND n.created_at BETWEEN now() - interval '1 day' AND now() - $1::interval)`, wait)
	if err != nil {
		return err
	}
	for _, u := range users {
		if err := s.tx(ctx, func(tx pgx.Tx) error {
			// Hai server cùng làm thì server đến sau đợi ở đây rồi không còn dòng nào để lấy.
			rows, err := tx.Query(ctx, `UPDATE notifications SET emailed_at = now() WHERE user_id = $1 AND read_at IS NULL
				AND emailed_at IS NULL AND created_at > now() - interval '1 day' RETURNING id::text`, u.ID)
			if err != nil {
				return err
			}
			ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
			if err != nil {
				return err
			}
			list, err := many[Notification](ctx, tx, notificationSelect+`AND n.id = ANY($1::uuid[]) ORDER BY n.created_at, n.id`, ids)
			if err != nil || len(list) == 0 {
				return err
			}
			subject, body := write(list)
			_, err = tx.Exec(ctx, `INSERT INTO email_jobs (recipient, subject, body) VALUES ($1, $2, $3)`, u.Email, subject, body)
			return err
		}); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) DeleteOldNotifications(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM notifications WHERE created_at < now() - interval '90 days'`)
	return err
}
