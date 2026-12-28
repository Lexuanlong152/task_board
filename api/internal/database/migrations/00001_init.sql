-- +goose Up
CREATE TABLE users (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email         text NOT NULL UNIQUE CHECK (email = lower(email)),
    name          text NOT NULL,
    password_hash text NOT NULL,
    avatar_file   text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- Chỉ lưu hash của token: lộ DB cũng không dùng lại được phiên đăng nhập.
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE password_resets (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id);

CREATE TABLE workspaces (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
    workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    role         text NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
    joined_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_idx ON workspace_members (user_id);

CREATE TABLE boards (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    name         text NOT NULL,
    archived_at  timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX boards_workspace_idx ON boards (workspace_id);

CREATE TABLE board_columns (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id    uuid NOT NULL REFERENCES boards ON DELETE CASCADE,
    name        text NOT NULL,
    position    bigint NOT NULL,
    archived_at timestamptz
);
CREATE INDEX board_columns_board_idx ON board_columns (board_id, position);

CREATE TABLE labels (
    id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id uuid NOT NULL REFERENCES boards ON DELETE CASCADE,
    name     text NOT NULL,
    color    text NOT NULL
);
CREATE INDEX labels_board_idx ON labels (board_id);

CREATE TABLE cards (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id    uuid NOT NULL REFERENCES boards ON DELETE CASCADE,
    column_id   uuid NOT NULL REFERENCES board_columns ON DELETE CASCADE,
    title       text NOT NULL,
    description text NOT NULL DEFAULT '',
    assignee_id uuid REFERENCES users ON DELETE SET NULL,
    due_date    date,
    priority    text NOT NULL DEFAULT 'none' CHECK (priority IN ('none', 'low', 'medium', 'high', 'urgent')),
    position    bigint NOT NULL,
    version     integer NOT NULL DEFAULT 1,
    archived_at timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cards_column_idx ON cards (column_id, position);
CREATE INDEX cards_board_idx ON cards (board_id);

CREATE TABLE card_labels (
    card_id  uuid NOT NULL REFERENCES cards ON DELETE CASCADE,
    label_id uuid NOT NULL REFERENCES labels ON DELETE CASCADE,
    PRIMARY KEY (card_id, label_id)
);
CREATE INDEX card_labels_label_idx ON card_labels (label_id);

-- Ghi từ giai đoạn 1 vì dữ liệu lịch sử không thể bổ sung lại về sau.
CREATE TABLE activity_logs (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    board_id   uuid NOT NULL REFERENCES boards ON DELETE CASCADE,
    card_id    uuid REFERENCES cards ON DELETE CASCADE,
    actor_id   uuid REFERENCES users ON DELETE SET NULL,
    action     text NOT NULL,
    data       jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_logs_board_idx ON activity_logs (board_id, created_at DESC);
CREATE INDEX activity_logs_card_idx ON activity_logs (card_id, created_at DESC);

-- +goose Down
DROP TABLE activity_logs, card_labels, cards, labels, board_columns, boards,
    workspace_members, workspaces, password_resets, sessions, users;
