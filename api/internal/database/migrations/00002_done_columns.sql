-- +goose Up
-- Cho biết cột nào nghĩa là "đã xong", để thẻ hoàn thành không bị tính là trễ hạn.
ALTER TABLE board_columns ADD COLUMN is_done boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE board_columns DROP COLUMN is_done;
