package mail

import (
	"context"
	"errors"
	"log/slog"
	"net/textproto"
	"time"

	"taskboard/api/internal/store"
)

const (
	pollEvery = 2 * time.Second
	// lease phải dài hơn lần gửi chậm nhất (kết nối + gửi, mỗi phần tối đa timeout), nếu không
	// worker khác sẽ gửi lại một thư đang được gửi.
	lease = 6 * timeout
)

// retryDelays là thời gian chờ sau mỗi lần gửi hỏng; hết danh sách thì bỏ thư.
var retryDelays = []time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute}

// Worker gửi các thư trong hàng đợi. Chạy nhiều worker cùng lúc, kể cả ở nhiều máy, vẫn an toàn.
//
// Mỗi thư được gửi ít nhất một lần: nếu tiến trình chết sau khi máy chủ mail nhận thư mà chưa kịp
// ghi lại thì thư sẽ được gửi lần nữa, với cùng Message-ID để hộp thư có thể nhận ra bản trùng.
type Worker struct {
	Store  *store.Store
	Sender Sender
}

// Run chạy tới khi ctx bị hủy; thư đang gửi dở được gửi nốt trước khi dừng.
func (w Worker) Run(ctx context.Context) {
	tick := time.NewTicker(pollEvery)
	defer tick.Stop()
	for {
		for ctx.Err() == nil {
			worked, err := w.SendNext(ctx)
			if err != nil && ctx.Err() == nil {
				slog.Error("email queue", "error", err)
			}
			if !worked || err != nil {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// SendNext xử lý một thư đến lượt và trả về false khi không có thư nào.
func (w Worker) SendNext(ctx context.Context) (bool, error) {
	job, err := w.Store.ClaimEmail(ctx, lease)
	if errors.Is(err, store.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	sendErr := w.Sender.Send(Message{ID: job.ID, To: job.To, Subject: job.Subject, Body: job.Body})

	// Kết quả phải được ghi cả khi server đang tắt, nếu không thư đã gửi sẽ bị gửi lại.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	switch {
	case sendErr == nil:
		return true, w.Store.EmailSent(ctx, job)
	case permanent(sendErr) || job.Attempt > len(retryDelays):
		slog.Error("email given up", "job", job.ID, "attempt", job.Attempt, "error", sendErr)
		return true, w.Store.EmailFailed(ctx, job, sendErr.Error())
	default:
		after := retryDelays[job.Attempt-1]
		slog.Warn("email will be retried", "job", job.ID, "attempt", job.Attempt, "after", after, "error", sendErr)
		return true, w.Store.RetryEmail(ctx, job, after, sendErr.Error())
	}
}

// permanent nhận ra mã 5xx của SMTP (sai mật khẩu, địa chỉ không tồn tại...): gửi lại cũng vô ích.
func permanent(err error) bool {
	var reply *textproto.Error
	return errors.As(err, &reply) && reply.Code >= 500
}
