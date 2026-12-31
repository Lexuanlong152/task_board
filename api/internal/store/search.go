package store

import (
	"context"
	"fmt"
	"strings"
)

type SearchHit struct {
	CardID        string `json:"cardId"`
	Title         string `json:"title"`
	BoardID       string `json:"boardId"`
	BoardName     string `json:"boardName"`
	BoardArchived bool   `json:"boardArchived"`
	WorkspaceName string `json:"workspaceName"`
	ColumnName    string `json:"columnName"`
	Match         string `json:"match"`   // title, description hoặc comment
	Snippet       string `json:"snippet"` // đoạn chữ quanh chỗ khớp; rỗng khi khớp ở tiêu đề
}

var escapeLike = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// Search tìm thẻ có đủ mọi từ, trong tiêu đề và mô tả hoặc trong cùng một bình luận, ở mọi bảng mà
// người dùng xem được. Thẻ và cột đã lưu trữ bị bỏ qua vì không mở ra được.
func (s *Store) Search(ctx context.Context, userID string, words []string) ([]SearchHit, error) {
	if len(words) == 0 {
		return []SearchHit{}, nil
	}
	args := []any{userID, words[0]}
	for _, w := range words {
		args = append(args, "%"+escapeLike.Replace(w)+"%")
	}
	// Mỗi từ là một điều kiện LIKE riêng để PostgreSQL dùng được chỉ mục trigram.
	all := func(text string) string {
		conditions := make([]string, len(words))
		for i := range words {
			conditions[i] = fmt.Sprintf("%s LIKE search_text($%d)", text, i+3)
		}
		return strings.Join(conditions, " AND ")
	}
	return many[SearchHit](ctx, s.pool, `WITH mine AS (
			SELECT b.id, b.name, b.archived_at IS NOT NULL AS archived, w.name AS workspace
			FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id JOIN boards b ON b.workspace_id = w.id
			WHERE m.user_id = $1),
		hits AS (
			SELECT c.id, CASE WHEN `+all("search_text(c.title)")+` THEN 1 ELSE 2 END AS place, NULL::uuid AS comment_id
			FROM cards c WHERE c.board_id IN (SELECT id FROM mine) AND `+all("search_text(c.title || ' ' || c.description)")+`
			UNION ALL
			SELECT c.id, 3, m.id
			FROM comments m JOIN cards c ON c.id = m.card_id
			WHERE c.board_id IN (SELECT id FROM mine) AND `+all("search_text(comment_text(m.body))")+`),
		best AS (SELECT DISTINCT ON (id) * FROM hits ORDER BY id, place),
		-- Chọn xong 30 thẻ rồi mới cắt đoạn trích, vì bỏ dấu cả một mô tả dài khá tốn.
		top AS (
			SELECT c.id, c.title, c.description, c.updated_at, h.place, h.comment_id, k.name AS column_name,
				b.id AS board_id, b.name AS board_name, b.archived, b.workspace
			FROM best h JOIN cards c ON c.id = h.id JOIN mine b ON b.id = c.board_id JOIN board_columns k ON k.id = c.column_id
			WHERE c.archived_at IS NULL AND k.archived_at IS NULL
			ORDER BY b.archived, h.place, c.updated_at DESC, c.id LIMIT 30)
		SELECT t.id, t.title, t.board_id, t.board_name, t.archived, t.workspace, t.column_name,
			(ARRAY['title', 'description', 'comment'])[t.place],
			CASE WHEN t.place = 1 THEN '' ELSE
				CASE WHEN start > 1 THEN '…' ELSE '' END || substr(x.body, start, 160) || CASE WHEN length(x.body) >= start + 160 THEN '…' ELSE '' END
			END
		FROM top t LEFT JOIN comments m ON m.id = t.comment_id
			CROSS JOIN LATERAL (SELECT normalize(CASE WHEN t.place = 3 THEN comment_text(m.body) ELSE t.description END, NFC) AS body) x
			CROSS JOIN LATERAL (SELECT greatest(strpos(search_text(x.body), search_text($2)) - 30, 1) AS start) y
		ORDER BY t.archived, t.place, t.updated_at DESC, t.id`, args...)
}
