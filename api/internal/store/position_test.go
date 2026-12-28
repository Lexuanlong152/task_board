package store

import (
	"cmp"
	"errors"
	"slices"
	"testing"
)

func ptr[T any](v T) *T { return &v }

func TestPlaceAfter(t *testing.T) {
	list := []slot{{"a", 1000}, {"b", 2000}}
	tests := map[string]struct {
		siblings []slot
		after    *string
		want     int64
	}{
		"danh sách rỗng": {nil, nil, 1000},
		"lên đầu":        {list, nil, 0},
		"xen giữa":       {list, ptr("a"), 1500},
		"xuống cuối":     {list, ptr("b"), 3000},
	}
	for name, tc := range tests {
		got, renumbered, err := placeAfter(tc.siblings, tc.after)
		if err != nil || got != tc.want || renumbered != nil {
			t.Errorf("%s: got %d, %v, %v; want %d", name, got, renumbered, err, tc.want)
		}
	}
	if _, _, err := placeAfter(list, ptr("đã bị chuyển đi")); !errors.Is(err, ErrStale) {
		t.Errorf("mốc không còn trong cột: got %v, want ErrStale", err)
	}
}

// Chèn liên tục vào cùng một khe sẽ hết khoảng trống; thứ tự vẫn phải đúng sau khi đánh số lại.
func TestPlaceAfterRenumbers(t *testing.T) {
	list := []slot{{"a", 1000}, {"z", 2000}}
	want := []string{"a", "z"}
	renumberings := 0
	for i := range 50 {
		id := string(rune('A' + i))
		pos, renumbered, err := placeAfter(list, ptr("a"))
		if err != nil {
			t.Fatal(err)
		}
		if renumbered != nil {
			renumberings++
			list = renumbered
		}
		list = append(list, slot{id, pos})
		slices.SortFunc(list, func(x, y slot) int { return cmp.Compare(x.Position, y.Position) })
		want = slices.Insert(want, 1, id)

		got := make([]string, len(list))
		for j, s := range list {
			got[j] = s.ID
			if j > 0 && s.Position == list[j-1].Position {
				t.Fatalf("trùng vị trí %d", s.Position)
			}
		}
		if !slices.Equal(got, want) {
			t.Fatalf("lần %d: got %v, want %v", i, got, want)
		}
	}
	if renumberings == 0 || renumberings > 10 {
		t.Errorf("số lần đánh số lại = %d, mong đợi ít nhưng khác 0", renumberings)
	}
}
