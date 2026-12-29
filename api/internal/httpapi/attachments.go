package httpapi

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"
	"unicode"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/files"
	"taskboard/api/internal/store"
)

const maxAttachmentBytes = 20 << 20

var errFileTooLarge = apiError{status: http.StatusRequestEntityTooLarge, Code: "too_large", Message: "File quá lớn, tối đa 20 MB."}

// uploadAttachment nhận thẳng nội dung file trong thân yêu cầu, tên file nằm ở ?name=.
func (s *Server) uploadAttachment(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.CardRes, authz.EditCards)
	if err != nil {
		return err
	}
	name := strings.TrimSpace(strings.Map(func(c rune) rune {
		if unicode.IsControl(c) {
			return -1
		}
		return c
	}, r.URL.Query().Get("name")))
	c := checks{}
	c.length("name", name, 1, 255, "Tên file phải có từ 1 đến 255 ký tự.")
	if err := c.err(); err != nil {
		return err
	}
	if r.ContentLength > maxAttachmentBytes {
		return errFileTooLarge
	}
	if !s.uploads.allow(currentUser(r).ID) {
		return apiError{status: http.StatusTooManyRequests, Code: "rate_limited", Message: "Bạn đã tải lên quá nhiều file. Hãy thử lại sau một giờ."}
	}
	// Hạn đọc chung của server là 30 giây, quá ngắn cho file lớn qua mạng chậm.
	if err := http.NewResponseController(w).SetReadDeadline(time.Now().Add(files.UploadTime)); err != nil {
		return err
	}
	saved, err := s.files.Save(r.Context(), store.NewAttachment{
		BoardID: access.BoardID, CardID: id, UploaderID: currentUser(r).ID, Name: name,
	}, http.MaxBytesReader(w, r.Body, maxAttachmentBytes))
	if tooLarge := (*http.MaxBytesError)(nil); errors.As(err, &tooLarge) {
		return errFileTooLarge
	}
	if errors.Is(err, io.ErrUnexpectedEOF) {
		return badRequest("File chưa được gửi hết. Hãy thử lại.")
	}
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusCreated, saved)
}

// getAttachment trả file do người khác đăng trên cùng tên miền với ứng dụng, nên chỉ ảnh mới được hiện
// trong trình duyệt; mọi thứ khác, như HTML hay SVG, chỉ được tải về.
func (s *Server) getAttachment(w http.ResponseWriter, r *http.Request) error {
	id, _, err := s.authorize(r, store.AttachmentRes, authz.ViewBoard)
	if err != nil {
		return err
	}
	file, err := s.store.Attachment(r.Context(), id)
	if err != nil {
		return err
	}
	kind, disposition := "application/octet-stream", "attachment"
	if file.ImageType != nil {
		kind, disposition = *file.ImageType, "inline"
	}
	h := w.Header()
	h.Set("Content-Type", kind)
	h.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": file.Name}))
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Cache-Control", "private, no-cache") // được lưu lại, nhưng mỗi lần dùng phải hỏi server để kiểm tra quyền
	http.ServeFile(w, r, s.files.Path(id))
	return nil
}

func (s *Server) deleteAttachment(w http.ResponseWriter, r *http.Request) error {
	id, access, err := s.authorize(r, store.AttachmentRes, authz.EditCards)
	if err != nil {
		return err
	}
	if err := s.store.DeleteAttachment(r.Context(), access.BoardID, id, currentUser(r).ID); err != nil {
		return err
	}
	return noContent(w)
}
