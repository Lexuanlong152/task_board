package store

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	accessTTL = 15 * time.Minute
	// SessionIdleTTL là thời gian một phiên còn sống khi không ai dùng.
	SessionIdleTTL = 7 * 24 * time.Hour
	sessionMaxTTL  = 30 * 24 * time.Hour // dùng đều đặn thì sau chừng này vẫn phải đăng nhập lại
	// refreshGrace cho phép gửi lại refresh token vừa bị thay, phòng khi câu trả lời bị rớt trên mạng
	// hoặc hai tab cùng làm mới. Quá hạn này thì coi là token bị đánh cắp.
	refreshGrace = time.Minute
)

// SessionTokens là hash của cặp token; bản gốc chỉ nằm trong cookie của trình duyệt.
type SessionTokens struct{ Access, Refresh []byte }

func (s *Store) CreateSession(ctx context.Context, userID string, t SessionTokens) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()`, userID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO sessions (user_id, access_hash, access_expires_at, refresh_hash, expires_at)
			VALUES ($1, $2, now() + $3::interval, $4, now() + $5::interval)`, userID, t.Access, accessTTL, t.Refresh, SessionIdleTTL)
		return err
	})
}

func (s *Store) UserBySession(ctx context.Context, accessHash []byte) (User, error) {
	return one[User](ctx, s.pool, `SELECT `+userColumns+` FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.access_hash = $1 AND s.access_expires_at > now()`, accessHash)
}

// RefreshSession đổi refresh token lấy cặp token mới. Mỗi refresh token chỉ dùng một lần: nếu bản
// đã bị thay lại xuất hiện thì có hai người đang giữ nó, nên cả phiên bị xóa.
func (s *Store) RefreshSession(ctx context.Context, refreshHash []byte, next SessionTokens) error {
	stolen := false
	err := s.tx(ctx, func(tx pgx.Tx) error {
		var id string
		var current, inGrace bool
		if err := tx.QueryRow(ctx, `SELECT id, refresh_hash = $1, coalesce(refreshed_at > now() - $2::interval, false)
			FROM sessions WHERE (refresh_hash = $1 OR previous_hash = $1) AND expires_at > now() FOR UPDATE`,
			refreshHash, refreshGrace).Scan(&id, &current, &inGrace); err != nil {
			return notFound(err)
		}
		if !current && !inGrace {
			stolen = true
			_, err := tx.Exec(ctx, `DELETE FROM sessions WHERE id = $1`, id)
			return err
		}
		// refreshed_at giữ nguyên khi gửi lại token cũ, nếu không khoảng cho phép sẽ bị kéo dài mãi.
		_, err := tx.Exec(ctx, `UPDATE sessions SET access_hash = $2, refresh_hash = $3, previous_hash = $4,
				refreshed_at = CASE WHEN $5 THEN now() ELSE refreshed_at END,
				access_expires_at = least(now() + $6::interval, created_at + $8::interval),
				expires_at = least(now() + $7::interval, created_at + $8::interval)
			WHERE id = $1`, id, next.Access, next.Refresh, refreshHash, current, accessTTL, SessionIdleTTL, sessionMaxTTL)
		return err
	})
	if err == nil && stolen {
		slog.Warn("refresh token cũ bị dùng lại, đã khóa phiên")
		return ErrNotFound
	}
	return err
}

// DeleteSession tìm phiên bằng một trong hai token, vì lúc đăng xuất access token có thể đã hết hạn.
func (s *Store) DeleteSession(ctx context.Context, t SessionTokens) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE access_hash = $1 OR refresh_hash = $2`, t.Access, t.Refresh)
	return err
}
