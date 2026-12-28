package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// EmailJob là một thư đã được worker nhận. Attempt đếm từ 1 và cũng là thẻ giữ chỗ: worker chậm
// quá hạn giữ thì không ghi đè được kết quả của worker nhận lại thư sau nó.
type EmailJob struct {
	ID      string
	Attempt int
	To      string
	Subject string
	Body    string
}

func enqueueInviteEmail(ctx context.Context, tx pgx.Tx, inviteID, to, subject, body string) error {
	_, err := tx.Exec(ctx, `INSERT INTO email_jobs (invite_id, recipient, subject, body) VALUES ($1, $2, $3, $4)`, inviteID, to, subject, body)
	return err
}

// ClaimEmail nhận một thư đến lượt gửi, hoặc ErrNotFound khi hàng đợi trống. Thư được giữ trong
// khoảng lease thay vì khóa dòng suốt lúc gửi; worker chết giữa chừng thì hết hạn giữ, thư tự quay lại hàng đợi.
func (s *Store) ClaimEmail(ctx context.Context, lease time.Duration) (EmailJob, error) {
	return one[EmailJob](ctx, s.pool, `UPDATE email_jobs SET attempts = attempts + 1, run_at = now() + $1::interval
		WHERE id = (SELECT id FROM email_jobs WHERE status = 'pending' AND run_at <= now() ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
		RETURNING id, attempts, recipient, subject, body`, lease)
}

func (s *Store) EmailSent(ctx context.Context, job EmailJob) error {
	return s.finishEmail(ctx, job, `status = 'sent', body = NULL, last_error = NULL`)
}

func (s *Store) EmailFailed(ctx context.Context, job EmailJob, reason string) error {
	return s.finishEmail(ctx, job, `status = 'failed', body = NULL, last_error = $3`, reason)
}

func (s *Store) RetryEmail(ctx context.Context, job EmailJob, after time.Duration, reason string) error {
	return s.finishEmail(ctx, job, `run_at = now() + $4::interval, last_error = $3`, reason, after)
}

// finishEmail không coi việc không có dòng nào khớp là lỗi: lời mời có thể vừa bị thu hồi trong lúc gửi.
func (s *Store) finishEmail(ctx context.Context, job EmailJob, set string, args ...any) error {
	_, err := s.pool.Exec(ctx, `UPDATE email_jobs SET `+set+` WHERE id = $1 AND attempts = $2 AND status = 'pending'`,
		append([]any{job.ID, job.Attempt}, args...)...)
	return err
}
