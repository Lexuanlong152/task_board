# Task Board

[![CI](https://github.com/Lexuanlong152/task_board/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/Lexuanlong152/task_board/actions/workflows/ci.yml)

Bảng công việc kéo thả cho nhóm nhỏ. Giao diện Next.js, API viết bằng Go, dữ liệu trong PostgreSQL.

## Chạy trên máy

Cần Docker, Go 1.27 và Node 22.

```bash
docker compose up -d            # PostgreSQL (cổng 5434) và Mailpit

cd api
go run ./cmd/seed               # tạo dữ liệu mẫu, chỉ cần một lần
go run ./cmd/server             # API ở http://127.0.0.1:8090

cd web                          # mở terminal khác
npm install
npm run dev                     # http://localhost:3000
```

Email đặt lại mật khẩu không được gửi ra ngoài mà nằm trong Mailpit: http://localhost:8026.

Tài khoản mẫu, mật khẩu chung `taskboard123`:

| Email | Vai trò |
|---|---|
| an@demo.local | Chủ nhóm |
| binh@demo.local | Quản trị |
| chi@demo.local | Thành viên |
| dung@demo.local | Người xem |

## Kiểm thử

```bash
cd api
TEST_DATABASE_URL='postgres://taskboard:taskboard@127.0.0.1:5434/taskboard?sslmode=disable' go test ./...

cd web
npx playwright install chromium # một lần
npx playwright test             # tự bật API và web nếu chưa chạy
```

Trên PowerShell, đặt biến bằng `$env:TEST_DATABASE_URL = '...'` rồi chạy `go test ./...`. Thiếu biến này thì các test cần database sẽ bị bỏ qua.

GitHub Actions chạy toàn bộ các bước trên khi push lên `main`, `develop` hoặc mở pull request. Test trình duyệt fail thì trace nằm trong mục Artifacts của lần chạy.

## Cách hoạt động

```
Trình duyệt ──> Next.js (3000) ──/api/*──> Go (8090) ──> PostgreSQL
```

- **Thứ tự thẻ và cột** lưu bằng số cách nhau 1000. Kéo vào giữa hai thẻ thì lấy số ở giữa nên thường chỉ cập nhật một dòng; hết chỗ mới đánh số lại cả cột. Xem `api/internal/store/position.go`.
- **Kéo đồng thời**: mỗi lần kéo khóa dòng của bảng trong giao dịch, nên các lần kéo xếp hàng và không trùng vị trí.
- **Sửa đồng thời**: mỗi thẻ có số phiên bản. Hai người sửa hai trường khác nhau thì được gộp; sửa cùng một trường thì người lưu sau được hỏi giữ bản nào. Xem `patchCard` trong `web/src/lib/api.ts`.
- **Kéo mượt**: giao diện đổi ngay, yêu cầu gửi lần lượt; server báo lỗi thì thẻ về chỗ cũ. Xem `web/src/lib/data.ts`.
- **Phân quyền** kiểm tra ở server, định nghĩa một chỗ trong `api/internal/authz/authz.go`. Người ngoài nhóm nhận 404 để không biết bảng có tồn tại.
- **Đăng nhập** bằng cookie httpOnly; database chỉ lưu hash của token.
- **Lịch sử** thay đổi đã được ghi vào bảng `activity_logs`, chưa có màn hình xem.

## Cấu hình

API đọc `ADDR`, `DATABASE_URL`, `APP_URL`, `UPLOAD_DIR`, `SMTP_ADDR`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` (mặc định trong `api/internal/config/config.go`). Web đọc `API_URL` lúc build. Khi `APP_URL` là `https://`, cookie chỉ gửi qua HTTPS.

## Lộ trình

- [x] **Giai đoạn 1**: tài khoản, nhóm, bảng, cột, thẻ, kéo thả
- [ ] **Giai đoạn 2**: mời thành viên, thời gian thực, checklist, bình luận, đính kèm, thông báo
- [ ] **Giai đoạn 3**: tìm kiếm và lọc, lịch sử hoạt động, lịch, thống kê
