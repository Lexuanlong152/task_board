package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/realtime"
	"taskboard/api/internal/store"
)

const (
	liveHeartbeat = 20 * time.Second // phải ngắn hơn nhiều so với viewerTTL trong store
	liveTimeout   = 10 * time.Second
	livePause     = 200 * time.Millisecond // gộp các thay đổi dồn dập, ví dụ kéo nhiều thẻ liên tiếp
)

type liveMessage struct {
	// changed: hãy tải lại bảng; viewers: danh sách người đang xem; notifications: hãy tải lại thông báo; ping
	Type string   `json:"type"`
	IDs  []string `json:"ids,omitempty"` // chỉ có ở viewers
}

// live giữ một WebSocket cho mỗi tab đang mở bảng. Kết nối chỉ báo "có thay đổi", không mang dữ liệu
// của bảng; trình duyệt tải lại qua GET /boards/{id}, nơi quyền được kiểm tra như mọi khi.
func (s *Server) live(w http.ResponseWriter, r *http.Request) error {
	boardID, access, err := s.authorize(r, store.Board, authz.ViewBoard)
	if err != nil {
		return err
	}
	cookie, err := r.Cookie(accessCookie)
	if err != nil {
		return errUnauthorized
	}
	app, err := url.Parse(s.cfg.AppURL)
	if err != nil {
		return err
	}
	// Leave phải chạy sau cùng: khi tắt, server đợi mọi kết nối Leave rồi mới đóng database, nên dòng
	// người xem phải được xóa trước đó.
	sub := s.hub.Join(boardID, access.WorkspaceID, currentUser(r).ID)
	defer s.hub.Leave(sub)
	viewerID, err := s.store.AddViewer(r.Context(), boardID, access.WorkspaceID, hashToken(cookie.Value))
	if err != nil {
		return err
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		if err := s.store.RemoveViewer(ctx, viewerID); err != nil {
			slog.Error("remove viewer", "error", err)
		}
	}()

	// WebSocket không bị chặn khác nguồn như fetch, nên phải tự kiểm tra Origin: nếu không, trang lạ
	// có thể mở kết nối bằng cookie của người dùng.
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{app.Host}})
	if err != nil {
		return nil // Accept đã trả lời lỗi
	}
	defer ws.CloseNow()
	s.serveLive(ws.CloseRead(r.Context()), ws, sub, boardID, viewerID)
	return nil
}

func (s *Server) serveLive(ctx context.Context, ws *websocket.Conn, sub *realtime.Sub, boardID, viewerID string) {
	send := func(m liveMessage) error {
		ctx, cancel := context.WithTimeout(ctx, liveTimeout)
		defer cancel()
		return wsjson.Write(ctx, ws, m)
	}
	sub.Signal(realtime.Signals{Viewers: true})
	heartbeat := time.NewTicker(liveHeartbeat)
	defer heartbeat.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.hub.Stopped():
			_ = ws.Close(websocket.StatusGoingAway, "server đang khởi động lại")
			return
		case <-sub.Wake():
			sigs := sub.Take()
			if sigs.Viewers {
				ids, allowed, err := s.store.Viewers(ctx, boardID, viewerID)
				if err != nil {
					return
				}
				if !allowed {
					_ = ws.Close(websocket.StatusPolicyViolation, "không còn quyền xem")
					return
				}
				if send(liveMessage{Type: "viewers", IDs: ids}) != nil {
					return
				}
			}
			if sigs.Notifications && send(liveMessage{Type: "notifications"}) != nil {
				return
			}
			if sigs.Changed {
				if send(liveMessage{Type: "changed"}) != nil {
					return
				}
				select {
				case <-ctx.Done():
				case <-time.After(livePause):
				}
			}
		case <-heartbeat.C:
			allowed, err := s.store.KeepViewer(ctx, viewerID)
			if err != nil {
				return
			}
			if !allowed {
				_ = ws.Close(websocket.StatusPolicyViolation, "không còn quyền xem")
				return
			}
			// ping của WebSocket cho server biết trình duyệt còn sống; JavaScript không thấy được nó nên
			// phải gửi thêm một tin thường để trình duyệt biết server còn sống.
			if send(liveMessage{Type: "ping"}) != nil {
				return
			}
			ping, cancel := context.WithTimeout(ctx, liveTimeout)
			err = ws.Ping(ping)
			cancel()
			if err != nil {
				return
			}
		}
	}
}
