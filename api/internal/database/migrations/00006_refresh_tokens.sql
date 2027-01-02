-- +goose Up
-- Mỗi phiên có hai token: access ngắn hạn gửi kèm mọi yêu cầu, refresh chỉ dùng để xin cặp mới.
-- Phiên cũ không có refresh token nên mọi người phải đăng nhập lại một lần.
DROP TABLE sessions;
CREATE TABLE sessions (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    access_hash       bytea NOT NULL UNIQUE,
    access_expires_at timestamptz NOT NULL,
    refresh_hash      bytea NOT NULL UNIQUE,
    previous_hash     bytea UNIQUE, -- refresh token vừa bị thay, để nhận ra khi nó bị dùng lại
    refreshed_at      timestamptz,
    expires_at        timestamptz NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- +goose Down
DROP TABLE sessions;
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
