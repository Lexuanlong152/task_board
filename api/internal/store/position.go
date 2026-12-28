package store

import (
	"context"
	"slices"

	"github.com/jackc/pgx/v5"
)

// positionGap là khoảng cách mặc định giữa hai vị trí (1000, 2000, ...). Nhờ khoảng trống
// này, một lần kéo thường chỉ cập nhật đúng một dòng.
const positionGap = 1000

type slot struct {
	ID       string
	Position int64
}

// placeAfter tính vị trí để đặt một phần tử ngay sau afterID (nil = đầu danh sách).
// siblings phải được sắp xếp và không chứa phần tử đang di chuyển. Khi hai phần tử kề
// nhau đã hết khoảng trống, renumbered chứa vị trí mới cho toàn bộ siblings.
func placeAfter(siblings []slot, afterID *string) (position int64, renumbered []slot, err error) {
	index := 0
	if afterID != nil {
		i := slices.IndexFunc(siblings, func(s slot) bool { return s.ID == *afterID })
		if i < 0 {
			return 0, nil, ErrStale
		}
		index = i + 1
	}

	switch {
	case len(siblings) == 0:
		return positionGap, nil, nil
	case index == 0:
		return siblings[0].Position - positionGap, nil, nil
	case index == len(siblings):
		return siblings[index-1].Position + positionGap, nil, nil
	}
	prev, next := siblings[index-1].Position, siblings[index].Position
	if next-prev >= 2 {
		return prev + (next-prev)/2, nil, nil
	}

	renumbered = make([]slot, len(siblings))
	for i, s := range siblings {
		rank := int64(i + 1)
		if i >= index {
			rank++
		}
		renumbered[i] = slot{s.ID, rank * positionGap}
	}
	return int64(index+1) * positionGap, renumbered, nil
}

func savePositions(ctx context.Context, tx pgx.Tx, table string, slots []slot) error {
	if len(slots) == 0 {
		return nil
	}
	ids, positions := make([]string, len(slots)), make([]int64, len(slots))
	for i, s := range slots {
		ids[i], positions[i] = s.ID, s.Position
	}
	_, err := tx.Exec(ctx, `UPDATE `+pgx.Identifier{table}.Sanitize()+` t SET position = u.position
		FROM unnest($1::uuid[], $2::bigint[]) AS u(id, position) WHERE t.id = u.id`, ids, positions)
	return err
}
