-- +goose Up
-- Mọi thay đổi mà người khác cần thấy đều phát NOTIFY từ trigger, nên không đoạn code nào quên báo được.
-- Tín hiệu chỉ được gửi khi giao dịch hoàn tất, và các tín hiệu giống nhau trong một giao dịch gộp làm một.
-- Nội dung có dạng "loại:id"; người nhận tự tải lại dữ liệu qua API để quyền vẫn được kiểm tra ở một chỗ.

-- +goose StatementBegin
CREATE FUNCTION notify_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    changed jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
BEGIN
    PERFORM pg_notify('taskboard', TG_ARGV[0] || ':' || (changed ->> TG_ARGV[1]));
    RETURN NULL;
END $$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION notify_card_label() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('taskboard', 'board:' || board_id) FROM cards
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.card_id ELSE NEW.card_id END;
    RETURN NULL;
END $$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION notify_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM pg_notify('taskboard', 'workspace:' || workspace_id) FROM workspace_members WHERE user_id = NEW.id;
    RETURN NULL;
END $$;
-- +goose StatementEnd

CREATE TRIGGER notify AFTER INSERT OR UPDATE OR DELETE ON cards FOR EACH ROW EXECUTE FUNCTION notify_change('board', 'board_id');
CREATE TRIGGER notify AFTER INSERT OR UPDATE OR DELETE ON board_columns FOR EACH ROW EXECUTE FUNCTION notify_change('board', 'board_id');
CREATE TRIGGER notify AFTER INSERT OR UPDATE OR DELETE ON labels FOR EACH ROW EXECUTE FUNCTION notify_change('board', 'board_id');
CREATE TRIGGER notify AFTER UPDATE ON boards FOR EACH ROW EXECUTE FUNCTION notify_change('board', 'id');
CREATE TRIGGER notify AFTER INSERT OR DELETE ON card_labels FOR EACH ROW EXECUTE FUNCTION notify_card_label();
CREATE TRIGGER notify AFTER INSERT OR UPDATE OR DELETE ON workspace_members FOR EACH ROW EXECUTE FUNCTION notify_change('workspace', 'workspace_id');
CREATE TRIGGER notify AFTER UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION notify_change('workspace', 'id');
CREATE TRIGGER notify AFTER UPDATE OF name, avatar_file, email ON users FOR EACH ROW EXECUTE FUNCTION notify_user();

-- Mỗi dòng là một kết nối đang mở bảng. Đăng xuất, bị xóa khỏi nhóm hay xóa bảng đều xóa dòng này
-- theo khóa ngoại, và server ngắt kết nối nào không còn dòng của mình.
CREATE UNLOGGED TABLE board_viewers (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id     uuid NOT NULL REFERENCES boards ON DELETE CASCADE,
    workspace_id uuid NOT NULL,
    user_id      uuid NOT NULL,
    session_id   uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
    seen_at      timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_members ON DELETE CASCADE
);
CREATE INDEX board_viewers_board_idx ON board_viewers (board_id);
CREATE INDEX board_viewers_member_idx ON board_viewers (workspace_id, user_id);
CREATE INDEX board_viewers_session_idx ON board_viewers (session_id);
CREATE TRIGGER notify AFTER INSERT OR DELETE ON board_viewers FOR EACH ROW EXECUTE FUNCTION notify_change('viewers', 'board_id');

-- +goose Down
DROP TABLE board_viewers;
DROP TRIGGER notify ON users;
DROP TRIGGER notify ON workspaces;
DROP TRIGGER notify ON workspace_members;
DROP TRIGGER notify ON card_labels;
DROP TRIGGER notify ON boards;
DROP TRIGGER notify ON labels;
DROP TRIGGER notify ON board_columns;
DROP TRIGGER notify ON cards;
DROP FUNCTION notify_user, notify_card_label, notify_change;
