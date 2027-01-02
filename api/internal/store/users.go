package store

import (
	"context"

	"github.com/jackc/pgx/v5"
)

type User struct {
	ID                 string
	Email              string
	Name               string
	AvatarFile         *string
	EmailNotifications bool // nhận thông báo qua email
}

const userColumns = `u.id, u.email, u.name, u.avatar_file, u.email_notifications`

// CreateUser tạo tài khoản chưa nối với Google, dùng cho dữ liệu mẫu và test.
func (s *Store) CreateUser(ctx context.Context, email, name string) (User, error) {
	u, err := one[User](ctx, s.pool, `INSERT INTO users AS u (email, name) VALUES ($1, $2) RETURNING `+userColumns, email, name)
	if isUniqueViolation(err) {
		return User{}, ErrEmailTaken
	}
	return u, err
}

// SignInWithGoogle tìm tài khoản theo mã Google, hoặc tạo mới. Tài khoản có sẵn cùng email mà
// chưa nối với Google thì được nối; email phải được Google xác minh trước khi gọi hàm này.
func (s *Store) SignInWithGoogle(ctx context.Context, sub, email, name string) (user User, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		// Email đổi bên Google thì cập nhật theo, trừ khi một tài khoản khác đang giữ email đó.
		user, err = one[User](ctx, tx, `UPDATE users u SET email = CASE
				WHEN EXISTS (SELECT 1 FROM users o WHERE o.email = $2 AND o.id <> u.id) THEN u.email ELSE $2 END
			WHERE u.google_sub = $1 RETURNING `+userColumns, sub, email)
		if err != ErrNotFound {
			return err
		}
		user, err = one[User](ctx, tx, `INSERT INTO users AS u (email, name, google_sub) VALUES ($1, $2, $3)
			ON CONFLICT (email) DO UPDATE SET google_sub = excluded.google_sub
			WHERE u.google_sub IS NULL OR u.google_sub = excluded.google_sub
			RETURNING `+userColumns, email, name, sub)
		if err == ErrNotFound {
			return ErrEmailTaken
		}
		return err
	})
	return user, err
}

// UnlinkGoogle gỡ các tài khoản Google có mã bắt đầu bằng prefix và đăng xuất họ. Dùng khi
// chuyển từ Google giả sang Google thật trên cùng một database.
func (s *Store) UnlinkGoogle(ctx context.Context, prefix string) error {
	_, err := s.pool.Exec(ctx, `WITH unlinked AS (UPDATE users SET google_sub = NULL WHERE starts_with(google_sub, $1) RETURNING id)
		DELETE FROM sessions WHERE user_id IN (SELECT id FROM unlinked)`, prefix)
	return err
}

// UpdateUser chỉ đổi các tham số khác nil.
func (s *Store) UpdateUser(ctx context.Context, userID string, name *string, emailNotifications *bool) (User, error) {
	return one[User](ctx, s.pool, `UPDATE users u SET name = coalesce($2, name), email_notifications = coalesce($3, email_notifications)
		WHERE u.id = $1 RETURNING `+userColumns, userID, name, emailNotifications)
}

// SetAvatar đổi tệp ảnh (nil = gỡ ảnh) và trả về tên tệp cũ để dọn dẹp.
func (s *Store) SetAvatar(ctx context.Context, userID string, file *string) (user User, previous *string, err error) {
	err = s.tx(ctx, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT avatar_file FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&previous); err != nil {
			return notFound(err)
		}
		user, err = one[User](ctx, tx, `UPDATE users u SET avatar_file = $2 WHERE u.id = $1 RETURNING `+userColumns, userID, file)
		return err
	})
	return user, previous, err
}
