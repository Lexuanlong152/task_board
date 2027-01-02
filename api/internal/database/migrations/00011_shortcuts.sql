-- +goose Up
-- Lối tắt riêng của từng người: bảng đã gắn sao và lần mở gần nhất. Rời nhóm rồi vào lại thì vẫn còn,
-- nên khi đọc phải luôn lọc theo workspace_members.
CREATE TABLE board_shortcuts (
    user_id   uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    board_id  uuid NOT NULL REFERENCES boards ON DELETE CASCADE,
    starred   boolean NOT NULL DEFAULT false,
    opened_at timestamptz,
    PRIMARY KEY (user_id, board_id)
);
CREATE INDEX board_shortcuts_board_idx ON board_shortcuts (board_id);

-- Cho trang "Dành cho bạn": thẻ được giao và thẻ vừa làm.
CREATE INDEX cards_assignee_idx ON cards (assignee_id) WHERE archived_at IS NULL;
CREATE INDEX activity_logs_actor_idx ON activity_logs (actor_id, id DESC);

-- +goose Down
DROP INDEX activity_logs_actor_idx, cards_assignee_idx;
DROP TABLE board_shortcuts;
