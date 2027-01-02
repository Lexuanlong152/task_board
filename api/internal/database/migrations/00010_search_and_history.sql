-- +goose Up
-- Tìm kiếm bỏ qua dấu và chữ hoa: "dat lich" tìm ra "Đặt lịch". Cả hai extension đều là loại
-- "trusted" nên chủ database tự cài được, không cần quyền superuser.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- unaccent chỉ được khai báo STABLE vì từ điển có thể bị đổi; ở đây từ điển được chỉ rõ và không đổi,
-- nên khai báo lại IMMUTABLE để đánh chỉ mục được.
CREATE FUNCTION search_text(value text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    AS $$ SELECT lower(public.unaccent('public.unaccent', normalize(value, NFC))) $$;

-- Bỏ mã người được nhắc, nếu không gõ vài chữ số cũng ra bình luận chẳng liên quan.
CREATE FUNCTION comment_text(body text) RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
    AS $$ SELECT regexp_replace(body, '<@[0-9a-f-]{36}>', '', 'g') $$;

CREATE INDEX cards_search_idx ON cards USING gin (search_text(title || ' ' || description) gin_trgm_ops);
CREATE INDEX comments_search_idx ON comments USING gin (search_text(comment_text(body)) gin_trgm_ops);

-- Lịch sử được đọc từng trang theo id.
DROP INDEX activity_logs_board_idx, activity_logs_card_idx;
CREATE INDEX activity_logs_board_idx ON activity_logs (board_id, id DESC);
CREATE INDEX activity_logs_card_idx ON activity_logs (card_id, id DESC);

-- Từ nay lần sửa thẻ ghi cả giá trị cũ và mới: {"changes": {"priority": {"from": "low", "to": "high"}}}.
-- Các dòng cũ chỉ biết tên trường, nên thành {"changes": {"priority": {}}}.
UPDATE activity_logs SET data = jsonb_build_object('changes',
    (SELECT coalesce(jsonb_object_agg(field, '{}'::jsonb), '{}') FROM jsonb_array_elements_text(data -> 'fields') field))
WHERE action = 'card.updated' AND data ? 'fields';

-- +goose Down
UPDATE activity_logs SET data = jsonb_build_object('fields',
    (SELECT coalesce(jsonb_agg(field), '[]') FROM jsonb_object_keys(data -> 'changes') field))
WHERE action = 'card.updated' AND data ? 'changes';
DROP INDEX activity_logs_board_idx, activity_logs_card_idx;
CREATE INDEX activity_logs_board_idx ON activity_logs (board_id, created_at DESC);
CREATE INDEX activity_logs_card_idx ON activity_logs (card_id, created_at DESC);
DROP INDEX cards_search_idx, comments_search_idx;
DROP FUNCTION comment_text, search_text;
DROP EXTENSION pg_trgm, unaccent;
