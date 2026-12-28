-- +goose Up
-- Đăng nhập chỉ còn qua Google. google_sub là mã tài khoản cố định của Google; email thì có
-- thể đổi chủ nên không dùng làm khóa. Tài khoản cũ được nối theo email ở lần đăng nhập đầu.
ALTER TABLE users ADD COLUMN google_sub text UNIQUE;
ALTER TABLE users DROP COLUMN password_hash;
DROP TABLE password_resets;
-- Email của tài khoản mật khẩu chưa từng được xác minh, nên không giữ lại phiên nào của họ.
DELETE FROM sessions;

-- +goose Down
-- Mật khẩu cũ đã mất: chuỗi rỗng không khớp hash nào nên các tài khoản phải đặt lại mật khẩu.
ALTER TABLE users ADD COLUMN password_hash text NOT NULL DEFAULT '';
ALTER TABLE users DROP COLUMN google_sub;
CREATE TABLE password_resets (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);
