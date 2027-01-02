package store

import (
	"context"
	"encoding/json"
	"time"
)

const activityPage = 30

type Activity struct {
	ID        int64           `json:"id"`
	ActorID   *string         `json:"actorId"`
	CardID    *string         `json:"cardId"`
	CardTitle *string         `json:"cardTitle"` // tên hiện tại của thẻ
	Action    string          `json:"action"`
	Data      json.RawMessage `json:"data"`
	CreatedAt time.Time       `json:"createdAt"`
}

type ActivityPage struct {
	Items  []Activity // mới nhất trước
	More   bool
	People []Person // người làm và người được giao thẻ, kể cả người đã rời nhóm
}

// Activity đọc một trang lịch sử của bảng, hoặc của riêng một thẻ khi cardID khác nil. before là id
// của dòng cuối trang trước, 0 là trang đầu.
func (s *Store) Activity(ctx context.Context, boardID string, cardID *string, before int64) (p ActivityPage, err error) {
	where, id := `l.board_id = $1`, boardID
	if cardID != nil {
		where, id = `l.card_id = $1`, *cardID
	}
	p.Items, err = many[Activity](ctx, s.pool, `SELECT l.id, l.actor_id::text, l.card_id::text, c.title, l.action, l.data, l.created_at
		FROM activity_logs l LEFT JOIN cards c ON c.id = l.card_id
		WHERE `+where+` AND ($2 = 0 OR l.id < $2) ORDER BY l.id DESC LIMIT $3`, id, before, activityPage+1)
	if err != nil {
		return p, err
	}
	if p.More = len(p.Items) > activityPage; p.More {
		p.Items = p.Items[:activityPage]
	}
	ids := make([]int64, len(p.Items))
	for i, a := range p.Items {
		ids[i] = a.ID
	}
	p.People, err = many[Person](ctx, s.pool, `WITH l AS (SELECT actor_id, data #> '{changes,assigneeId}' AS assignee FROM activity_logs WHERE id = ANY($1))
		SELECT id, name, avatar_file FROM users WHERE id IN (
			SELECT actor_id FROM l UNION SELECT (assignee ->> 'from')::uuid FROM l UNION SELECT (assignee ->> 'to')::uuid FROM l)`, ids)
	return p, err
}

type ColumnName struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ColumnNames gồm cả cột đã lưu trữ hoặc đã xóa, vì lịch sử vẫn nhắc tới chúng.
func (s *Store) ColumnNames(ctx context.Context, boardID string) ([]ColumnName, error) {
	return many[ColumnName](ctx, s.pool, `SELECT id, name FROM board_columns WHERE board_id = $1
		UNION ALL SELECT (data ->> 'columnId')::uuid, data ->> 'name' FROM activity_logs WHERE board_id = $1 AND action = 'column.deleted'`, boardID)
}
