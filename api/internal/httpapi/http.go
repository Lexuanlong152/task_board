package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/store"
)

type apiError struct {
	status  int
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Fields  map[string]string `json:"fields,omitempty"`
	Current any               `json:"current,omitempty"` // bản mới nhất khi xung đột
}

func (e apiError) Error() string { return e.Code }

func badRequest(message string) error {
	return apiError{status: http.StatusBadRequest, Code: "bad_request", Message: message}
}

const forbiddenMessage = "Vai trò của bạn không cho phép thao tác này."

var storeErrors = map[error]apiError{
	store.ErrNotFound:       {status: 404, Code: "not_found", Message: "Không tìm thấy nội dung này hoặc bạn không có quyền xem."},
	store.ErrStale:          {status: 409, Code: "stale", Message: "Dự án vừa được người khác thay đổi. Hãy thử lại."},
	store.ErrColumnArchived: {status: 409, Code: "column_archived", Message: "Cột này đang được lưu trữ. Hãy khôi phục cột trước."},
	store.ErrNotArchived:    {status: 409, Code: "not_archived", Message: "Mục này vừa được khôi phục. Hãy lưu trữ lại trước khi xóa."},
	store.ErrNotMember:      {status: 400, Code: "not_member", Message: "Người phụ trách phải là thành viên của nhóm."},
	store.ErrUnknownLabel:   {status: 400, Code: "unknown_label", Message: "Nhãn này không còn trong dự án."},
	store.ErrInvalidInvite:  {status: 404, Code: "invalid_invite", Message: "Lời mời không còn hiệu lực. Hãy xin người mời một lời mời mới."},
	store.ErrInviteEmail:    {status: 403, Code: "invite_email", Message: "Lời mời này được gửi cho một địa chỉ email khác."},
	store.ErrAlreadyMember:  {status: 409, Code: "already_member", Message: "Người này đã ở trong nhóm.", Fields: map[string]string{"email": "Người này đã ở trong nhóm."}},
	store.ErrLastOwner:      {status: 409, Code: "last_owner", Message: "Nhóm cần ít nhất một chủ nhóm. Hãy chuyển vai trò chủ nhóm cho người khác trước."},
	store.ErrTooManyFiles:   {status: 409, Code: "too_many_files", Message: fmt.Sprintf("Mỗi thẻ có tối đa %d file. Hãy xóa bớt file cũ trước.", store.MaxAttachments)},
	store.ErrForbidden:      {status: 403, Code: "forbidden", Message: forbiddenMessage},
}

func handle(fn func(http.ResponseWriter, *http.Request) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := fn(w, r); err != nil {
			writeError(w, r, err)
		}
	}
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	var out apiError
	var conflict store.ConflictError
	switch {
	case errors.As(err, &out):
	case errors.As(err, &conflict):
		out = apiError{status: 409, Code: "version_conflict", Message: "Thẻ này vừa được người khác sửa.", Current: conflict.Current}
	default:
		for target, mapped := range storeErrors {
			if errors.Is(err, target) {
				out = mapped
			}
		}
		if out.status == 0 {
			slog.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
			out = apiError{status: 500, Code: "internal", Message: "Có lỗi ở máy chủ. Hãy thử lại sau ít phút."}
		}
	}
	_ = writeJSON(w, out.status, map[string]any{"error": out})
}

func writeJSON(w http.ResponseWriter, status int, body any) error {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	return json.NewEncoder(w).Encode(body)
}

func noContent(w http.ResponseWriter) error {
	w.WriteHeader(http.StatusNoContent)
	return nil
}

func readJSON[T any](w http.ResponseWriter, r *http.Request) (T, error) {
	var v T
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		return v, badRequest("Dữ liệu gửi lên không hợp lệ.")
	}
	return v, nil
}

// nullable phân biệt trường vắng mặt, trường null và trường có giá trị trong JSON PATCH.
type nullable struct {
	Set   bool
	Value *string
}

func (n *nullable) UnmarshalJSON(data []byte) error {
	n.Set = true
	return json.Unmarshal(data, &n.Value)
}

func (n nullable) patch() **string {
	if !n.Set {
		return nil
	}
	return &n.Value
}

// checks gom lỗi theo từng trường để giao diện hiển thị cạnh ô nhập.
type checks map[string]string

func (c checks) length(field, value string, min, max int, message string) {
	if n := utf8.RuneCountInString(value); n < min || n > max {
		c[field] = message
	}
}

func (c checks) err() error {
	if len(c) == 0 {
		return nil
	}
	return apiError{status: http.StatusUnprocessableEntity, Code: "validation", Message: "Hãy kiểm tra lại các ô được đánh dấu.", Fields: c}
}

func validID(id string) bool {
	return len(id) == 36 && uuid.Validate(id) == nil
}

func optionalID(id *string) error {
	if id != nil && !validID(*id) {
		return badRequest("Mã định danh không hợp lệ.")
	}
	return nil
}

// authorize kiểm tra quyền ở server cho tài nguyên {id} trên URL. Bảng đang lưu trữ chỉ
// đọc được; riêng ManageBoards được miễn để còn khôi phục bảng.
func (s *Server) authorize(r *http.Request, kind store.Resource, action authz.Action) (id string, access store.Access, err error) {
	id = chi.URLParam(r, "id")
	if !validID(id) {
		return "", access, store.ErrNotFound
	}
	access, err = s.store.Access(r.Context(), currentUser(r).ID, kind, id)
	if err != nil {
		return "", access, err
	}
	if !access.Role.Can(action) {
		return "", access, apiError{status: 403, Code: "forbidden", Message: forbiddenMessage}
	}
	if access.BoardArchived && action != authz.ViewBoard && action != authz.ManageBoards {
		return "", access, apiError{status: 409, Code: "board_archived", Message: "Dự án này đang được lưu trữ nên không thể sửa."}
	}
	return id, access, nil
}

// limiter đếm số lần thử theo khóa trong một cửa sổ thời gian cố định, lưu trong bộ nhớ.
type limiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	hits   map[string]*hit
}

type hit struct {
	count int
	until time.Time
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{max: max, window: window, hits: map[string]*hit{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if len(l.hits) > 10_000 {
		for k, h := range l.hits {
			if now.After(h.until) {
				delete(l.hits, k)
			}
		}
	}
	h := l.hits[key]
	if h == nil || now.After(h.until) {
		h = &hit{until: now.Add(l.window)}
		l.hits[key] = h
	}
	h.count++
	return h.count <= l.max
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.hits, key)
}
