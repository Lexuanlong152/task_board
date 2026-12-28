package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

type User struct {
	ID         string
	Email      string
	Name       string
	AvatarFile *string
}

const userColumns = `u.id, u.email, u.name, u.avatar_file`

func (s *Store) CreateUser(ctx context.Context, email, name, passwordHash string) (User, error) {
	u, err := one[User](ctx, s.pool, `INSERT INTO users AS u (email, name, password_hash) VALUES ($1, $2, $3)
		RETURNING `+userColumns, email, name, passwordHash)
	if isUniqueViolation(err) {
		return User{}, ErrEmailTaken
	}
	return u, err
}

func (s *Store) UserByEmail(ctx context.Context, email string) (User, error) {
	return one[User](ctx, s.pool, `SELECT `+userColumns+` FROM users u WHERE u.email = $1`, email)
}

func (s *Store) PasswordHash(ctx context.Context, userID string) (hash string, err error) {
	err = s.pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, userID).Scan(&hash)
	return hash, notFound(err)
}

func (s *Store) RenameUser(ctx context.Context, userID, name string) (User, error) {
	return one[User](ctx, s.pool, `UPDATE users u SET name = $2 WHERE u.id = $1 RETURNING `+userColumns, userID, name)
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

func (s *Store) CreateSession(ctx context.Context, userID string, tokenHash []byte, expires time.Time) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()`, userID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`, tokenHash, userID, expires)
		return err
	})
}

func (s *Store) UserBySession(ctx context.Context, tokenHash []byte) (User, error) {
	return one[User](ctx, s.pool, `SELECT `+userColumns+` FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()`, tokenHash)
}

func (s *Store) DeleteSession(ctx context.Context, tokenHash []byte) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

func (s *Store) CreatePasswordReset(ctx context.Context, userID string, tokenHash []byte, expires time.Time) error {
	_, err := s.pool.Exec(ctx, `INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`, tokenHash, userID, expires)
	return err
}

// ResetPassword đổi mật khẩu bằng token dùng một lần, đồng thời đăng xuất mọi thiết bị
// và hủy các link đặt lại khác của tài khoản.
func (s *Store) ResetPassword(ctx context.Context, tokenHash []byte, passwordHash string) error {
	return s.tx(ctx, func(tx pgx.Tx) error {
		var userID string
		err := tx.QueryRow(ctx, `DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING user_id`, tokenHash).Scan(&userID)
		if notFound(err) == ErrNotFound {
			return ErrInvalidToken
		} else if err != nil {
			return err
		}
		for _, sql := range []string{
			`DELETE FROM password_resets WHERE user_id = $1`,
			`DELETE FROM sessions WHERE user_id = $1`,
		} {
			if _, err := tx.Exec(ctx, sql, userID); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1`, userID, passwordHash)
		return err
	})
}
