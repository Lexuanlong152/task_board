// Package realtime chuyển tín hiệu thay đổi từ PostgreSQL tới các kết nối đang mở trên server này.
// Nhiều server cùng nghe một database nên người dùng ở server nào cũng nhận được.
package realtime

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

type Source interface {
	Listen(ctx context.Context, ready func(), changed func(kind, id string)) error
	SweepViewers(ctx context.Context) error
}

type Hub struct {
	source  Source
	stopped chan struct{}
	open    sync.WaitGroup

	mu   sync.Mutex
	subs map[*Sub]struct{}
}

// Sub là phần hub nhìn thấy của một kết nối. Tín hiệu là cờ chứ không phải hàng đợi: nhiều thay đổi dồn
// dập gộp làm một, nên kết nối chậm không làm nghẽn hub hay tốn thêm bộ nhớ.
type Sub struct {
	board, workspace, user string
	wake                   chan struct{}

	mu   sync.Mutex
	sigs Signals
}

type Signals struct{ Changed, Viewers, Notifications bool }

func NewHub(source Source) *Hub {
	return &Hub{source: source, stopped: make(chan struct{}), subs: map[*Sub]struct{}{}}
}

// Stopped đóng khi server đang tắt; các kết nối phải tự kết thúc.
func (h *Hub) Stopped() <-chan struct{} { return h.stopped }

// Join phải được gọi trước khi báo cho trình duyệt là đã kết nối, để không sót thay đổi nào ở giữa.
func (h *Hub) Join(board, workspace, user string) *Sub {
	s := &Sub{board: board, workspace: workspace, user: user, wake: make(chan struct{}, 1)}
	h.open.Add(1)
	h.mu.Lock()
	h.subs[s] = struct{}{}
	h.mu.Unlock()
	return s
}

func (h *Hub) Leave(s *Sub) {
	h.mu.Lock()
	delete(h.subs, s)
	h.mu.Unlock()
	h.open.Done()
}

func (s *Sub) Wake() <-chan struct{} { return s.wake }

// Take lấy các tín hiệu đang chờ và xóa chúng.
func (s *Sub) Take() Signals {
	s.mu.Lock()
	defer s.mu.Unlock()
	sigs := s.sigs
	s.sigs = Signals{}
	return sigs
}

func (s *Sub) Signal(add Signals) {
	s.mu.Lock()
	s.sigs.Changed = s.sigs.Changed || add.Changed
	s.sigs.Viewers = s.sigs.Viewers || add.Viewers
	s.sigs.Notifications = s.sigs.Notifications || add.Notifications
	s.mu.Unlock()
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (h *Hub) signal(sigs Signals, match func(*Sub) bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs {
		if match(s) {
			s.Signal(sigs)
		}
	}
}

func (h *Hub) changed(kind, id string) {
	switch kind {
	case "board":
		h.signal(Signals{Changed: true}, func(s *Sub) bool { return s.board == id })
	case "workspace":
		h.signal(Signals{Changed: true}, func(s *Sub) bool { return s.workspace == id })
	case "user":
		h.signal(Signals{Notifications: true}, func(s *Sub) bool { return s.user == id })
	case "viewers":
		h.signal(Signals{Viewers: true}, func(s *Sub) bool { return s.board == id })
	}
}

// Run nghe tới khi ctx bị hủy, rồi đợi mọi kết nối đóng xong mới trở về.
func (h *Hub) Run(ctx context.Context) {
	sweep := time.NewTicker(30 * time.Second)
	defer sweep.Stop()
	go func() {
		for {
			if err := h.source.SweepViewers(ctx); err != nil && ctx.Err() == nil {
				slog.Error("sweep viewers", "error", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-sweep.C:
			}
		}
	}()
	everything := func() {
		h.signal(Signals{Changed: true, Viewers: true, Notifications: true}, func(*Sub) bool { return true })
	}
	for ctx.Err() == nil {
		err := h.source.Listen(ctx, everything, h.changed)
		if ctx.Err() == nil {
			slog.Error("mất đường nghe thay đổi, đang nối lại", "error", err)
			select {
			case <-ctx.Done():
			case <-time.After(time.Second):
			}
		}
	}
	close(h.stopped)
	h.open.Wait()
}
