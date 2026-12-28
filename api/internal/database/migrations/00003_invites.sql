-- +goose Up
-- email NULL là link dùng nhiều lần tới khi hết hạn; có email là lời mời một lần cho đúng người đó.
CREATE TABLE invites (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    token_hash   bytea NOT NULL UNIQUE,
    email        text CHECK (email = lower(email)),
    role         text NOT NULL CHECK (role IN ('admin', 'member', 'viewer')),
    created_by   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    UNIQUE (workspace_id, email)
);

-- +goose Down
DROP TABLE invites;
