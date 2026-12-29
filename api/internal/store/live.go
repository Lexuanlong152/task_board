package store

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	// viewerTTL là thời gian một kết nối còn được coi là đang mở nếu server giữ nó ngừng báo.
	viewerTTL = time.Minute
	// listenCheck là chu kỳ thử lại đường nghe, để phát hiện kết nối chết mà không có lỗi.
	listenCheck = 30 * time.Second
)

// AddViewer ghi nhận một kết nối mở bảng. Trả về ErrNotFound khi phiên hoặc tư cách thành viên vừa mất.
func (s *Store) AddViewer(ctx context.Context, boardID, workspaceID string, accessHash []byte) (id string, err error) {
	err = s.pool.QueryRow(ctx, `INSERT INTO board_viewers (board_id, workspace_id, user_id, session_id)
		SELECT $1, $2, user_id, id FROM sessions WHERE access_hash = $3 RETURNING id`, boardID, workspaceID, accessHash).Scan(&id)
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23503" {
		return "", ErrNotFound
	}
	return id, notFound(err)
}

// KeepViewer báo kết nối vẫn mở và trả về false khi nó không còn được phép.
func (s *Store) KeepViewer(ctx context.Context, id string) (bool, error) {
	tag, err := s.pool.Exec(ctx, `UPDATE board_viewers v SET seen_at = now() FROM sessions s
		WHERE v.id = $1 AND s.id = v.session_id AND s.expires_at > now()`, id)
	return tag.RowsAffected() == 1, err
}

func (s *Store) RemoveViewer(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM board_viewers WHERE id = $1`, id)
	return err
}

// SweepViewers dọn các kết nối của server đã chết đột ngột.
func (s *Store) SweepViewers(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM board_viewers WHERE seen_at < now() - $1::interval`, viewerTTL)
	return err
}

// Viewers trả về những người đang mở bảng, mỗi người một lần dù mở nhiều tab, và kết nối viewerID có
// còn được phép không.
func (s *Store) Viewers(ctx context.Context, boardID, viewerID string) (userIDs []string, allowed bool, err error) {
	type row struct{ ID, UserID string }
	rows, err := many[row](ctx, s.pool, `SELECT id, user_id FROM board_viewers WHERE board_id = $1 ORDER BY user_id`, boardID)
	if err != nil {
		return nil, false, err
	}
	for _, r := range rows {
		allowed = allowed || r.ID == viewerID
		userIDs = append(userIDs, r.UserID)
	}
	return slices.Compact(userIDs), allowed, nil
}

// Listen nghe tín hiệu thay đổi từ mọi server tới khi mất kết nối hoặc ctx bị hủy. Tín hiệu phát lúc
// chưa nghe sẽ mất, nên ready được gọi ngay khi bắt đầu nghe để người gọi coi như mọi thứ đã đổi.
func (s *Store) Listen(ctx context.Context, ready func(), changed func(kind, id string)) error {
	pooled, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	conn := pooled.Hijack() // giữ mãi một kết nối thì không nên chiếm chỗ trong pool
	defer conn.Close(context.WithoutCancel(ctx))
	if _, err := conn.Exec(ctx, `LISTEN taskboard`); err != nil {
		return err
	}
	ready()
	for {
		n, err := waitNotification(ctx, conn)
		if err != nil {
			return err
		}
		if n != nil {
			kind, id, _ := strings.Cut(n.Payload, ":")
			changed(kind, id)
		}
	}
}

// waitNotification trả về nil khi yên lặng đủ lâu mà kết nối vẫn sống.
func waitNotification(ctx context.Context, conn *pgx.Conn) (*pgconn.Notification, error) {
	wait, cancel := context.WithTimeout(ctx, listenCheck)
	defer cancel()
	n, err := conn.WaitForNotification(wait)
	if err == nil || ctx.Err() != nil || wait.Err() == nil {
		return n, err
	}
	check, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return nil, conn.Ping(check)
}
