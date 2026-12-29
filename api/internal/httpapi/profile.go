package httpapi

import (
	"bytes"
	"crypto/rand"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/go-chi/chi/v5"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"

	"taskboard/api/internal/store"
)

const (
	maxAvatarBytes  = 5 << 20
	maxAvatarPixels = 40_000_000
	avatarSize      = 256
)

type userDTO struct {
	ID        string  `json:"id"`
	Email     string  `json:"email"`
	Name      string  `json:"name"`
	AvatarURL *string `json:"avatarUrl"`
}

func newUserDTO(u store.User) userDTO {
	return userDTO{ID: u.ID, Email: u.Email, Name: u.Name, AvatarURL: avatarURL(u.AvatarFile)}
}

func avatarURL(file *string) *string {
	if file == nil {
		return nil
	}
	url := "/api/avatars/" + *file
	return &url
}

// meDTO có thêm các lựa chọn riêng mà thành viên khác không được thấy.
type meDTO struct {
	userDTO
	EmailNotifications bool `json:"emailNotifications"`
}

func newMeDTO(u store.User) meDTO { return meDTO{newUserDTO(u), u.EmailNotifications} }

func (s *Server) me(w http.ResponseWriter, r *http.Request) error {
	return writeJSON(w, http.StatusOK, newMeDTO(currentUser(r)))
}

func (s *Server) updateMe(w http.ResponseWriter, r *http.Request) error {
	in, err := readJSON[struct {
		Name               *string
		EmailNotifications *bool
	}](w, r)
	if err != nil {
		return err
	}
	c := checks{}
	if in.Name != nil {
		*in.Name = strings.TrimSpace(*in.Name)
		c.length("name", *in.Name, 1, 80, "Nhập tên của bạn, tối đa 80 ký tự.")
	}
	if err := c.err(); err != nil {
		return err
	}
	user, err := s.store.UpdateUser(r.Context(), currentUser(r).ID, in.Name, in.EmailNotifications)
	if err != nil {
		return err
	}
	return writeJSON(w, http.StatusOK, newMeDTO(user))
}

func (s *Server) uploadAvatar(w http.ResponseWriter, r *http.Request) error {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxAvatarBytes))
	if err != nil {
		return apiError{status: 413, Code: "too_large", Message: "Ảnh quá lớn, tối đa 5 MB."}
	}
	picture, err := squareJPEG(raw)
	if err != nil {
		return err
	}

	name := strings.ToLower(rand.Text()) + ".jpg"
	if err := os.MkdirAll(s.avatarDir(), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(s.avatarDir(), name), picture, 0o644); err != nil {
		return err
	}
	return s.changeAvatar(w, r, &name)
}

func (s *Server) deleteAvatar(w http.ResponseWriter, r *http.Request) error {
	return s.changeAvatar(w, r, nil)
}

func (s *Server) changeAvatar(w http.ResponseWriter, r *http.Request, name *string) error {
	user, previous, err := s.store.SetAvatar(r.Context(), currentUser(r).ID, name)
	if err != nil {
		return err
	}
	if previous != nil {
		if err := os.Remove(filepath.Join(s.avatarDir(), *previous)); err != nil {
			slog.Warn("remove old avatar", "error", err)
		}
	}
	return writeJSON(w, http.StatusOK, newMeDTO(user))
}

func (s *Server) avatarDir() string { return filepath.Join(s.cfg.UploadDir, "avatars") }

var avatarName = regexp.MustCompile(`^[a-z2-7]+\.jpg$`)

func (s *Server) avatar(w http.ResponseWriter, r *http.Request) error {
	name := chi.URLParam(r, "file")
	if !avatarName.MatchString(name) {
		return store.ErrNotFound
	}
	path := filepath.Join(s.avatarDir(), name)
	if _, err := os.Stat(path); err != nil {
		return store.ErrNotFound
	}
	// Mỗi lần đổi ảnh là một tên mới nên có thể cache vĩnh viễn.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeFile(w, r, path)
	return nil
}

// squareJPEG cắt giữa và mã hóa lại ảnh. Tệp gốc không bao giờ được lưu, nên nội dung lạ
// và dữ liệu EXIF (như vị trí chụp) bị loại bỏ. Kích thước được kiểm tra trước khi giải nén.
func squareJPEG(raw []byte) ([]byte, error) {
	invalid := apiError{status: 415, Code: "bad_image", Message: "Chỉ nhận ảnh JPG, PNG hoặc WebP."}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, invalid
	}
	if cfg.Width*cfg.Height > maxAvatarPixels {
		return nil, apiError{status: 413, Code: "too_large", Message: "Ảnh có kích thước quá lớn."}
	}
	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, invalid
	}

	b := src.Bounds()
	side := min(b.Dx(), b.Dy())
	origin := image.Pt(b.Min.X+(b.Dx()-side)/2, b.Min.Y+(b.Dy()-side)/2)
	dst := image.NewRGBA(image.Rect(0, 0, avatarSize, avatarSize))
	draw.Draw(dst, dst.Bounds(), image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, image.Rectangle{Min: origin, Max: origin.Add(image.Pt(side, side))}, draw.Over, nil)

	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 88}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
