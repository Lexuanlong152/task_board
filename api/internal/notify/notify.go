// Package notify nhắc các thẻ sắp tới hạn và gửi email cho thông báo chưa được đọc.
package notify

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"taskboard/api/internal/store"
)

const (
	every = 30 * time.Second
	// emailWait cho người đang mở ứng dụng kịp thấy thông báo; đọc rồi thì khỏi gửi thư.
	emailWait = 2 * time.Minute
	remindAt  = 8 // giờ bắt đầu nhắc hạn, để không ai nhận thư lúc nửa đêm
)

type Worker struct {
	Store    *store.Store
	AppURL   string
	Location *time.Location // "hôm nay" của hạn chót được tính theo múi giờ này
}

func (w Worker) Run(ctx context.Context) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for {
		if err := w.Work(ctx, time.Now(), emailWait); err != nil && ctx.Err() == nil {
			slog.Error("notifications", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// Work làm một lượt. Các bước độc lập nên một bước hỏng không chặn bước khác.
func (w Worker) Work(ctx context.Context, now time.Time, wait time.Duration) error {
	var remind error
	if local := now.In(w.Location); local.Hour() >= remindAt {
		remind = w.Store.RemindDue(ctx, local.Format(time.DateOnly))
	}
	return errors.Join(remind, w.Store.EmailNotifications(ctx, wait, w.write), w.Store.DeleteOldNotifications(ctx))
}

func (w Worker) write(list []store.Notification) (subject, body string) {
	subject = fmt.Sprintf("Bạn có %d thông báo mới trên Task Board", len(list))
	if len(list) == 1 {
		short := list[0]
		short.CardTitle = shorten(short.CardTitle, 60)
		subject = sentence(short)
	}
	var b strings.Builder
	for _, n := range list {
		fmt.Fprintf(&b, "%s (dự án %s)\n%s/boards/%s?card=%s\n\n", sentence(n), n.BoardName, w.AppURL, n.BoardID, n.CardID)
	}
	fmt.Fprintf(&b, "Không muốn nhận những thư này nữa? Tắt trong hồ sơ của bạn: %s/profile\n", w.AppURL)
	return subject, b.String()
}

func sentence(n store.Notification) string {
	actor := "Một thành viên"
	if n.ActorName != nil {
		actor = *n.ActorName
	}
	switch n.Kind {
	case "assigned":
		return fmt.Sprintf("%s giao cho bạn thẻ “%s”", actor, n.CardTitle)
	case "mentioned":
		return fmt.Sprintf("%s nhắc tới bạn trong thẻ “%s”", actor, n.CardTitle)
	default:
		due := ""
		if n.DueDate != nil {
			if day, err := time.Parse(time.DateOnly, *n.DueDate); err == nil {
				due = " ngày " + day.Format("02/01")
			}
		}
		return fmt.Sprintf("Thẻ “%s” đến hạn%s", n.CardTitle, due)
	}
}

func shorten(text string, max int) string {
	if runes := []rune(text); len(runes) > max {
		return string(runes[:max]) + "…"
	}
	return text
}
