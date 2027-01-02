package store

import "context"

type WeekStats struct {
	Start   string `json:"start"` // thứ Hai, YYYY-MM-DD
	Created int    `json:"created"`
	Done    int    `json:"done"`
}

type BoardStats struct {
	Weeks []WeekStats `json:"weeks"` // cũ nhất trước, tuần cuối là tuần này
	// Trung vị số ngày từ lúc tạo tới lúc xong, của các thẻ xong trong những tuần trên. Dùng trung vị
	// để một thẻ bị bỏ quên nửa năm không kéo lệch con số.
	MedianDays *float64 `json:"medianDays"`
}

// finished là các thẻ đang ở cột hoàn thành, kể cả thẻ đã lưu trữ, cùng lúc chúng vào đó lần gần
// nhất. Thẻ bị kéo ngược ra thì không còn tính là xong. Thẻ tạo thẳng trong cột hoàn thành, hoặc
// có cột được đánh dấu hoàn thành sau khi thẻ đã ở đó, lấy lúc vào cột hiện tại.
const finished = `WITH finished AS (
	SELECT c.created_at, coalesce(
		(SELECT max(l.created_at) FROM activity_logs l
			JOIN board_columns t ON t.id = (l.data ->> 'to')::uuid LEFT JOIN board_columns f ON f.id = (l.data ->> 'from')::uuid
			WHERE l.card_id = c.id AND l.action = 'card.moved' AND t.is_done AND NOT coalesce(f.is_done, false)),
		(SELECT max(l.created_at) FROM activity_logs l WHERE l.card_id = c.id AND l.action = 'card.moved'),
		c.created_at) AS done_at
	FROM cards c JOIN board_columns k ON k.id = c.column_id
	WHERE c.board_id = $1 AND k.is_done) `

// Stats đếm theo tuần trong tám tuần gần nhất, tuần bắt đầu từ thứ Hai theo múi giờ của ứng dụng.
func (s *Store) Stats(ctx context.Context, boardID, timezone string) (st BoardStats, err error) {
	const firstWeek = `date_trunc('week', now() AT TIME ZONE $2) - interval '7 weeks'`
	st.Weeks, err = many[WeekStats](ctx, s.pool, finished+`
		SELECT to_char(w, 'YYYY-MM-DD'),
			(SELECT count(*) FROM cards WHERE board_id = $1 AND date_trunc('week', created_at AT TIME ZONE $2) = w),
			(SELECT count(*) FROM finished WHERE date_trunc('week', done_at AT TIME ZONE $2) = w)
		FROM generate_series(`+firstWeek+`, now() AT TIME ZONE $2, interval '1 week') w ORDER BY w`, boardID, timezone)
	if err != nil {
		return st, err
	}
	err = s.pool.QueryRow(ctx, finished+`
		SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM done_at - created_at) / 86400)
		FROM finished WHERE done_at > created_at AND done_at AT TIME ZONE $2 >= `+firstWeek, boardID, timezone).Scan(&st.MedianDays)
	return st, err
}
