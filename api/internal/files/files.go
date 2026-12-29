// Package files giữ nội dung file đính kèm trên đĩa và dọn những file không còn ai dùng.
package files

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/google/uuid"

	"taskboard/api/internal/store"
)

const (
	// UploadTime là thời gian tối đa cho một lần tải lên.
	UploadTime = 5 * time.Minute
	holdTime   = time.Hour // phải dài hơn UploadTime, nếu không file đang tải lên sẽ bị dọn
	sweepEvery = time.Minute
)

// imageTypes là các loại ảnh được hiện thẳng trong trang. SVG không có ở đây vì nó chứa được mã chạy.
var imageTypes = []string{"image/png", "image/jpeg", "image/gif", "image/webp"}

type Files struct {
	Dir   string
	Store *store.Store
}

func (f Files) Path(id string) string { return filepath.Join(f.Dir, id) }

// Save ghi file xuống đĩa rồi mới gắn vào thẻ, nên không bao giờ có file đính kèm mà thiếu nội dung.
func (f Files) Save(ctx context.Context, in store.NewAttachment, content io.Reader) (store.Attachment, error) {
	in.ID = uuid.NewString()
	if err := f.Store.ReserveFile(ctx, in.ID, holdTime); err != nil {
		return store.Attachment{}, err
	}
	saved, err := f.save(ctx, in, content)
	if err != nil {
		// Người dùng hủy giữa chừng thì ctx đã chết, nhưng vẫn phải dọn.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if err := f.Store.ReleaseFile(ctx, in.ID); err != nil {
			slog.Error("release file", "file", in.ID, "error", err)
		}
	}
	return saved, err
}

func (f Files) save(ctx context.Context, in store.NewAttachment, content io.Reader) (saved store.Attachment, err error) {
	if err := os.MkdirAll(f.Dir, 0o755); err != nil {
		return saved, err
	}
	out, err := os.OpenFile(f.Path(in.ID), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return saved, err
	}
	var head sniffer
	in.Size, err = io.Copy(io.MultiWriter(out, &head), content)
	if err := errors.Join(err, out.Close()); err != nil {
		return saved, err
	}
	// Loại file đoán từ nội dung, không tin tên hay loại do trình duyệt gửi.
	if kind := http.DetectContentType(head); slices.Contains(imageTypes, kind) {
		in.ImageType = &kind
	}
	return f.Store.AddAttachment(ctx, in)
}

// sniffer giữ lại 512 byte đầu, đủ cho http.DetectContentType.
type sniffer []byte

func (s *sniffer) Write(p []byte) (int, error) {
	*s = append(*s, p[:min(len(p), 512-len(*s))]...)
	return len(p), nil
}

// discard xóa file trước rồi mới quên nó; hỏng ở bước nào thì lần dọn sau làm lại.
func (f Files) discard(ctx context.Context, id string) {
	err := os.Remove(f.Path(id))
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		err = f.Store.ForgetFile(ctx, id)
	}
	if err != nil {
		slog.Error("remove file", "file", id, "error", err)
	}
}

func (f Files) Sweep(ctx context.Context) error {
	ids, err := f.Store.TrashedFiles(ctx)
	for _, id := range ids {
		f.discard(ctx, id)
	}
	return err
}

func (f Files) Run(ctx context.Context) {
	tick := time.NewTicker(sweepEvery)
	defer tick.Stop()
	for {
		if err := f.Sweep(ctx); err != nil && ctx.Err() == nil {
			slog.Error("sweep files", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
