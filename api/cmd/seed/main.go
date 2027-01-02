// Lệnh seed tạo dữ liệu mẫu để demo: bốn tài khoản, mỗi người một vai trò, và một bảng có sẵn thẻ.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"taskboard/api/internal/authz"
	"taskboard/api/internal/config"
	"taskboard/api/internal/database"
	"taskboard/api/internal/store"
)

func main() {
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

// addHistory tạo các thẻ đã xong và lưu trữ trong tám tuần qua, để trang thống kê có số liệu.
func addHistory(ctx context.Context, pool *pgxpool.Pool, st *store.Store, boardID string, columns []store.BoardColumn, people []string) error {
	for _, c := range []struct {
		title         string
		who           int
		created, done int // số ngày trước hôm nay
	}{
		{"Khảo sát ứng dụng của đối thủ", 0, 54, 49}, {"Vẽ luồng đặt lịch", 1, 53, 46},
		{"Chọn tên miền", 0, 47, 45}, {"Dựng dự án và CI", 1, 46, 40}, {"Bảng màu và kiểu chữ", 2, 44, 38},
		{"API danh sách dịch vụ", 1, 40, 33}, {"Trang chủ", 2, 38, 31}, {"Đăng nhập bằng số điện thoại", 1, 36, 26},
		{"Sửa lỗi hiện sai giờ trên iPhone", 2, 30, 28}, {"API khung giờ trống", 1, 29, 19}, {"Trang chi tiết dịch vụ", 2, 27, 18},
		{"Nhập danh sách nhân viên từ Excel", 1, 22, 12}, {"Viết hướng dẫn cho chủ salon", 0, 19, 11}, {"Tối ưu ảnh dịch vụ", 2, 15, 10},
		{"Khóa tài khoản sau 5 lần nhập sai mã", 1, 13, 5}, {"Thông báo khi khách hủy lịch", 2, 12, 4},
	} {
		card, err := st.CreateCard(ctx, boardID, columns[0].ID, people[0], c.title)
		if err != nil {
			return err
		}
		if _, err := st.MoveCard(ctx, boardID, card.ID, people[c.who], columns[2].ID, nil); err != nil {
			return err
		}
		if err := st.SetCardArchived(ctx, boardID, card.ID, people[c.who], true); err != nil {
			return err
		}
		if _, err := pool.Exec(ctx, `UPDATE cards SET created_at = now() - make_interval(days => $2), updated_at = now() - make_interval(days => $3),
			archived_at = now() - make_interval(days => $3) WHERE id = $1`, card.ID, c.created, c.done); err != nil {
			return err
		}
		if _, err := pool.Exec(ctx, `UPDATE activity_logs SET created_at = now() - make_interval(days => CASE action WHEN 'card.created' THEN $2::int ELSE $3::int END)
			WHERE card_id = $1`, card.ID, c.created, c.done); err != nil {
			return err
		}
	}
	return nil
}

func run(ctx context.Context) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	pool, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	st := store.New(pool)

	people := []struct {
		email, name string
		role        authz.Role
	}{
		{"an@demo.local", "Nguyễn Hoài An", authz.Owner},
		{"binh@demo.local", "Trần Thanh Bình", authz.Admin},
		{"chi@demo.local", "Lê Khánh Chi", authz.Member},
		{"dung@demo.local", "Phạm Tiến Dũng", authz.Viewer},
	}
	ids := make([]string, len(people))
	for i, p := range people {
		user, err := st.CreateUser(ctx, p.email, p.name)
		if errors.Is(err, store.ErrEmailTaken) {
			fmt.Println("Dữ liệu mẫu đã có sẵn, không tạo thêm.")
			return nil
		} else if err != nil {
			return err
		}
		ids[i] = user.ID
	}

	ws, err := st.CreateWorkspace(ctx, ids[0], "Nhóm Sản phẩm")
	if err != nil {
		return err
	}
	for i, p := range people[1:] {
		if err := st.AddMember(ctx, ws.ID, ids[i+1], p.role); err != nil {
			return err
		}
	}
	boardID, err := st.CreateBoard(ctx, ws.ID, ids[0], "Ra mắt ứng dụng đặt lịch")
	if err != nil {
		return err
	}
	if _, err := st.CreateBoard(ctx, ws.ID, ids[0], "Nội dung tháng 1"); err != nil {
		return err
	}
	columns, err := st.Columns(ctx, boardID)
	if err != nil {
		return err
	}
	labels := map[string]string{}
	for _, l := range []struct{ name, color string }{{"Giao diện", "purple"}, {"API", "teal"}, {"Lỗi", "red"}, {"Nghiên cứu", "yellow"}} {
		label, err := st.CreateLabel(ctx, boardID, l.name, l.color)
		if err != nil {
			return err
		}
		labels[l.name] = label.ID
	}

	if err := addHistory(ctx, pool, st, boardID, columns, ids); err != nil {
		return err
	}

	const nobody = -1
	const noDue = -1000
	cards := []struct {
		column             int
		title, description string
		assignee, due      int
		priority           string
		labels             []string
	}{
		{0, "Gửi email nhắc lịch trước 24 giờ", "Khách nhận email một ngày trước giờ hẹn.\n\n- Có nút đổi lịch\n- Có nút hủy lịch", 1, 5, "medium", []string{"API"}},
		{0, "Phỏng vấn 5 chủ salon về cách xếp lịch", "", 2, 2, "high", []string{"Nghiên cứu"}},
		{0, "Trang chọn dịch vụ trên điện thoại", "", nobody, noDue, "none", []string{"Giao diện"}},
		{0, "Viết điều khoản sử dụng", "", nobody, 12, "low", nil},
		{1, "Trùng lịch khi hai khách đặt cùng một giờ", "Tái hiện: mở hai trình duyệt, chọn cùng khung 9:00 rồi bấm đặt gần như đồng thời.", 1, -1, "urgent", []string{"Lỗi", "API"}},
		{1, "Màn hình lịch theo tuần cho nhân viên", "", 2, 0, "high", []string{"Giao diện"}},
		{2, "Thiết kế cơ sở dữ liệu lịch hẹn", "", 0, -6, "medium", []string{"API"}},
		{2, "Chọn cổng thanh toán", "", 0, noDue, "none", []string{"Nghiên cứu"}},
	}
	cardIDs := map[string]string{}
	for _, c := range cards {
		card, err := st.CreateCard(ctx, boardID, columns[c.column].ID, ids[0], c.title)
		if err != nil {
			return err
		}
		cardIDs[c.title] = card.ID
		patch := store.CardPatch{Version: card.Version, Description: &c.description, Priority: &c.priority}
		if c.assignee != nobody {
			assignee := &ids[c.assignee]
			patch.AssigneeID = &assignee
		}
		if c.due != noDue {
			day := time.Now().AddDate(0, 0, c.due).Format(time.DateOnly)
			due := &day
			patch.DueDate = &due
		}
		chosen := []string{}
		for _, name := range c.labels {
			chosen = append(chosen, labels[name])
		}
		patch.LabelIDs = &chosen
		if _, err := st.UpdateCard(ctx, ws.ID, card.ID, ids[0], patch); err != nil {
			return err
		}
	}

	reminder := cardIDs["Gửi email nhắc lịch trước 24 giờ"]
	for i, text := range []string{"Viết nội dung email", "Gửi thử tới Gmail và Outlook", "Thêm nút đổi lịch", "Thêm nút hủy lịch"} {
		item, err := st.AddChecklistItem(ctx, boardID, reminder, ids[1], text)
		if err != nil {
			return err
		}
		if done := i < 2; done {
			if err := st.UpdateChecklistItem(ctx, boardID, item.ID, ids[1], nil, &done); err != nil {
				return err
			}
		}
	}
	clash := cardIDs["Trùng lịch khi hai khách đặt cùng một giờ"]
	for _, c := range []struct {
		author    int
		mentioned []string
		body      string
	}{
		{1, []string{ids[0]}, "<@" + ids[0] + "> lỗi do kiểm tra chỗ trống và lưu lịch hẹn là hai bước riêng. Mình sẽ thêm ràng buộc trong database."},
		{0, []string{ids[1]}, "Đồng ý. <@" + ids[1] + "> nhớ thêm test hai người đặt cùng lúc nhé."},
	} {
		if _, err := st.AddComment(ctx, boardID, clash, ids[c.author], c.body, c.mentioned); err != nil {
			return err
		}
	}

	fmt.Println("Đã tạo dữ liệu mẫu. Chọn các tài khoản này ở trang đăng nhập của Google giả:")
	for _, p := range people {
		fmt.Printf("  %-18s %s (%s)\n", p.email, p.name, p.role)
	}
	return nil
}
