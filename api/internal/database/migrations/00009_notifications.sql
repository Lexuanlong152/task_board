-- +goose Up
ALTER TABLE users ADD COLUMN email_notifications boolean NOT NULL DEFAULT true;

-- Khóa ngoại tới workspace_members: rời nhóm thì thông báo của nhóm đó mất theo.
CREATE TABLE notifications (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    user_id      uuid NOT NULL,
    kind         text NOT NULL CHECK (kind IN ('assigned', 'mentioned', 'due_soon')),
    actor_id     uuid REFERENCES users ON DELETE SET NULL,
    card_id      uuid NOT NULL REFERENCES cards ON DELETE CASCADE,
    comment_id   uuid REFERENCES comments ON DELETE CASCADE,
    due_date     date,
    created_at   timestamptz NOT NULL DEFAULT now(),
    read_at      timestamptz,
    emailed_at   timestamptz,
    FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members ON DELETE CASCADE
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_member_idx ON notifications (workspace_id, user_id);
CREATE INDEX notifications_card_idx ON notifications (card_id);
CREATE INDEX notifications_comment_idx ON notifications (comment_id);
-- Mỗi hạn chót chỉ nhắc một lần, dù việc quét chạy bao nhiêu lần hay ở bao nhiêu server.
CREATE UNIQUE INDEX notifications_due_idx ON notifications (user_id, card_id, due_date) WHERE kind = 'due_soon';

CREATE INDEX cards_due_idx ON cards (due_date) WHERE assignee_id IS NOT NULL AND archived_at IS NULL;

CREATE TRIGGER notify AFTER INSERT OR DELETE OR UPDATE OF read_at ON notifications FOR EACH ROW EXECUTE FUNCTION notify_change('user', 'user_id');

-- +goose Down
DROP TABLE notifications;
DROP INDEX cards_due_idx;
ALTER TABLE users DROP COLUMN email_notifications;
