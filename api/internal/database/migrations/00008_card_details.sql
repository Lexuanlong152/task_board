-- +goose Up
CREATE TABLE checklist_items (
    id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    card_id uuid NOT NULL REFERENCES cards ON DELETE CASCADE,
    text    text NOT NULL,
    done    boolean NOT NULL DEFAULT false,
    seq     bigint GENERATED ALWAYS AS IDENTITY -- thứ tự thêm vào
);
CREATE INDEX checklist_items_card_idx ON checklist_items (card_id, seq);

-- Trong body, người được nhắc là <@mã người dùng>, nên đổi tên thì bình luận cũ hiện tên mới.
CREATE TABLE comments (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    card_id    uuid NOT NULL REFERENCES cards ON DELETE CASCADE,
    author_id  uuid REFERENCES users ON DELETE SET NULL,
    body       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    edited_at  timestamptz
);
CREATE INDEX comments_card_idx ON comments (card_id, created_at);

CREATE TABLE comment_mentions (
    comment_id uuid NOT NULL REFERENCES comments ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    PRIMARY KEY (comment_id, user_id)
);

-- Nội dung file nằm trong UPLOAD_DIR/attachments, tên trên đĩa là id.
CREATE TABLE attachments (
    id          uuid PRIMARY KEY,
    card_id     uuid NOT NULL REFERENCES cards ON DELETE CASCADE,
    uploader_id uuid REFERENCES users ON DELETE SET NULL,
    name        text NOT NULL,
    size        bigint NOT NULL,
    image_type  text, -- chỉ có ở ảnh được phép hiện thẳng trong trình duyệt
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_card_idx ON attachments (card_id, created_at);

-- File trên đĩa không nằm trong giao dịch, nên mọi file cần xóa được ghi vào đây rồi API dọn sau.
-- File đang tải lên cũng được ghi trước với hạn xa hơn: server chết giữa chừng thì nó vẫn được dọn.
CREATE TABLE file_trash (
    file         uuid PRIMARY KEY,
    delete_after timestamptz NOT NULL DEFAULT now()
);

-- Trigger bắt được cả khi file mất theo thẻ, bảng hay nhóm bị xóa.
-- +goose StatementBegin
CREATE FUNCTION trash_attachment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO file_trash (file) VALUES (OLD.id);
    RETURN NULL;
END $$;
-- +goose StatementEnd
CREATE TRIGGER trash AFTER DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION trash_attachment();

ALTER FUNCTION notify_card_label RENAME TO notify_card_part;
CREATE TRIGGER notify AFTER INSERT OR UPDATE OR DELETE ON checklist_items FOR EACH ROW EXECUTE FUNCTION notify_card_part();
CREATE TRIGGER notify AFTER INSERT OR UPDATE OR DELETE ON comments FOR EACH ROW EXECUTE FUNCTION notify_card_part();
CREATE TRIGGER notify AFTER INSERT OR DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION notify_card_part();

-- +goose Down
DROP TABLE file_trash, attachments, comment_mentions, comments, checklist_items;
DROP FUNCTION trash_attachment;
ALTER FUNCTION notify_card_part RENAME TO notify_card_label;
