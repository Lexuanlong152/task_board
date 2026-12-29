package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// MaxAttachments là số file tối đa trong một thẻ.
const MaxAttachments = 50

type Attachment struct {
	ID         string    `json:"id"`
	Name       string    `json:"name"`
	Size       int64     `json:"size"`
	ImageType  *string   `json:"imageType"` // null thì chỉ tải về, không hiện trong trang
	UploaderID *string   `json:"uploaderId"`
	CreatedAt  time.Time `json:"createdAt"`
}

const attachmentSelect = `SELECT id, name, size, image_type, uploader_id::text, created_at FROM attachments `

type NewAttachment struct {
	ID, BoardID, CardID, UploaderID, Name string
	Size                                  int64
	ImageType                             *string
}

// ReserveFile ghi trước tên file sắp được tạo trên đĩa. Nếu AddAttachment không bao giờ được gọi thì
// file bị dọn khi hết hạn giữ.
func (s *Store) ReserveFile(ctx context.Context, id string, hold time.Duration) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO file_trash (file, delete_after) VALUES ($1, now() + $2::interval)`, id, hold)
	return err
}

// AddAttachment gắn file đã ghi xong vào thẻ và bỏ nó khỏi danh sách chờ dọn, trong cùng giao dịch.
func (s *Store) AddAttachment(ctx context.Context, in NewAttachment) (out Attachment, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		// Khóa thẻ để hai lần tải lên cùng lúc không vượt quá giới hạn.
		if err := tx.QueryRow(ctx, `SELECT id FROM cards WHERE id = $1 FOR NO KEY UPDATE`, in.CardID).Scan(new(string)); err != nil {
			return notFound(err)
		}
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM attachments WHERE card_id = $1`, in.CardID).Scan(&count); err != nil {
			return err
		}
		if count >= MaxAttachments {
			return ErrTooManyFiles
		}
		if err := tx.QueryRow(ctx, `DELETE FROM file_trash WHERE file = $1 RETURNING file`, in.ID).Scan(new(string)); err != nil {
			return err // tải lên quá lâu nên file đã bị dọn
		}
		out, err = one[Attachment](ctx, tx, `INSERT INTO attachments (id, card_id, uploader_id, name, size, image_type) VALUES ($1, $2, $3, $4, $5, $6)
			RETURNING id, name, size, image_type, uploader_id::text, created_at`, in.ID, in.CardID, in.UploaderID, in.Name, in.Size, in.ImageType)
		if err != nil {
			return err
		}
		return logActivity(ctx, tx, in.BoardID, &in.CardID, in.UploaderID, "attachment.added", map[string]any{"name": in.Name})
	})
	return out, err
}

func (s *Store) Attachment(ctx context.Context, id string) (Attachment, error) {
	return one[Attachment](ctx, s.pool, attachmentSelect+`WHERE id = $1`, id)
}

func (s *Store) DeleteAttachment(ctx context.Context, boardID, id, actorID string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		var cardID, name string
		if err := tx.QueryRow(ctx, `DELETE FROM attachments WHERE id = $1 RETURNING card_id, name`, id).Scan(&cardID, &name); err != nil {
			return notFound(err)
		}
		return logActivity(ctx, tx, boardID, &cardID, actorID, "attachment.deleted", map[string]any{"name": name})
	})
}

// TrashedFiles trả về một đợt file đến lúc phải xóa khỏi đĩa.
func (s *Store) TrashedFiles(ctx context.Context) ([]string, error) {
	rows, err := s.pool.Query(ctx, `SELECT file::text FROM file_trash WHERE delete_after <= now() ORDER BY delete_after LIMIT 100`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ReleaseFile cho dọn ngay file của một lần tải lên hỏng. Nếu giao dịch thật ra đã xong thì không còn dòng
// nào để đổi, nên file đang dùng không bị xóa nhầm.
func (s *Store) ReleaseFile(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `UPDATE file_trash SET delete_after = now() WHERE file = $1`, id)
	return err
}

// ForgetFile được gọi sau khi file đã bị xóa hẳn khỏi đĩa.
func (s *Store) ForgetFile(ctx context.Context, id string) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM file_trash WHERE file = $1`, id)
	return err
}
