# Task Board

[![CI](https://github.com/Lexuanlong152/task_board/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/Lexuanlong152/task_board/actions/workflows/ci.yml)

Bảng công việc kéo thả cho nhóm nhỏ. Giao diện Next.js, API viết bằng Go, dữ liệu trong PostgreSQL.

## Chạy trên máy

Cần Docker, Go 1.27 và Node 22.

```bash
docker compose up -d            # PostgreSQL (cổng 5434) và Mailpit

cd api
go run ./cmd/seed               # tạo dữ liệu mẫu, chỉ cần một lần
go run ./cmd/fakegoogle         # Google giả để đăng nhập thử, mở terminal riêng
go run ./cmd/server             # API ở http://127.0.0.1:8090, mở terminal riêng

cd web                          # mở terminal khác
npm install
npm run dev                     # http://localhost:3000
```

Khi chưa cấu hình SMTP, email mời không được gửi ra ngoài mà nằm trong Mailpit: http://localhost:8026. Muốn gửi thật thì điền các dòng `SMTP_*` và `MAIL_FROM` trong `api/.env` theo hướng dẫn ở `api/.env.example`, rồi chạy lại API.

Khi chưa cấu hình Google, nút "Đăng nhập bằng Google" mở một trang giả để chọn tài khoản mẫu hoặc gõ email bất kỳ:

| Email | Vai trò |
|---|---|
| an@demo.local | Chủ nhóm |
| binh@demo.local | Quản trị |
| chi@demo.local | Thành viên |
| dung@demo.local | Người xem |

### Dùng Google thật

1. Mở [Google Cloud Console](https://console.cloud.google.com/auth/clients), tạo project, điền tên ứng dụng ở phần Branding.
2. Vào **Clients → Create client**, chọn **Web application**. Ở **Authorized redirect URIs** thêm đúng địa chỉ `http://localhost:3000/api/auth/google/callback`.
3. Chép `api/.env.example` thành `api/.env`, điền Client ID và Client secret, rồi chạy lại API. Không cần `fakegoogle` nữa.

Khi ứng dụng còn ở trạng thái Testing, chỉ các email được thêm vào **Audience → Test users** mới đăng nhập được. Khi deploy, thêm một redirect URI với tên miền thật và đặt `APP_URL` theo tên miền đó.

## Kiểm thử

```bash
cd api
TEST_DATABASE_URL='postgres://taskboard:taskboard@127.0.0.1:5434/taskboard?sslmode=disable' go test ./...

cd web
npx playwright install chromium # một lần
npx playwright test             # tự bật Google giả, API và web nếu chưa chạy
```

Trên PowerShell, đặt biến bằng `$env:TEST_DATABASE_URL = '...'` rồi chạy `go test ./...`. Thiếu biến này thì các test cần database sẽ bị bỏ qua.

GitHub Actions chạy toàn bộ các bước trên khi push lên `main`, `develop` hoặc mở pull request. Test trình duyệt fail thì trace nằm trong mục Artifacts của lần chạy.

## Cách hoạt động

```
Trình duyệt ──> Next.js (3000) ──/api/*──> Go (8090) ──> PostgreSQL
```

- **Tên gọi**: "dự án" trên giao diện là `board` trong code và database.
- **Thứ tự thẻ và cột** lưu bằng số cách nhau 1000. Kéo vào giữa hai thẻ thì lấy số ở giữa nên thường chỉ cập nhật một dòng; hết chỗ mới đánh số lại cả cột. Xem `api/internal/store/position.go`.
- **Kéo đồng thời**: mỗi lần kéo khóa dòng của bảng trong giao dịch, nên các lần kéo xếp hàng và không trùng vị trí.
- **Sửa đồng thời**: mỗi thẻ có số phiên bản. Hai người sửa hai trường khác nhau thì được gộp; sửa cùng một trường thì người lưu sau được hỏi giữ bản nào. Xem `patchCard` trong `web/src/lib/api.ts`.
- **Thời gian thực**: trigger trong PostgreSQL gọi `NOTIFY` mỗi khi dự án thay đổi, API nghe bằng một kết nối `LISTEN` rồi báo "có thay đổi" qua WebSocket, trình duyệt tải lại dự án. Tín hiệu không mang dữ liệu nên lỡ một cái cũng không sai, và chạy nhiều API cùng lúc vẫn được. Mất kết nối thì tự nối lại và tải bù. Xem `api/internal/realtime/hub.go` và `web/src/lib/live.ts`.
- **Người đang xem** nằm trong bảng `board_viewers`, có khóa ngoại tới phiên đăng nhập và thành viên nhóm: đăng xuất hoặc bị xóa khỏi nhóm thì dòng đó mất theo và kết nối bị đóng ngay.
- **Kéo mượt**: giao diện đổi ngay, yêu cầu gửi lần lượt; server báo lỗi thì thẻ về chỗ cũ. Xem `web/src/lib/data.ts`.
- **Giao diện**: ô nhập, ô chọn và lịch lấy từ shadcn/ui, nằm trong `web/src/components/ui`; icon dùng `iconsax-reactjs`. Lệnh `npx shadcn add` tạo file dùng `lucide-react`, nhớ đổi sang Iconsax.
- **Phân quyền** kiểm tra ở server, định nghĩa một chỗ trong `api/internal/authz/authz.go`. Người ngoài nhóm nhận 404 để không biết dự án có tồn tại.
- **Lời mời** qua email dùng một lần và chỉ đúng địa chỉ đó nhận được; link mời dùng chung tới khi hết hạn hoặc bị thu hồi. Người mời mất quyền thì lời mời họ tạo cũng mất hiệu lực. Xem `api/internal/store/members.go`.
- **Email** nằm trong hàng đợi ở bảng `email_jobs`, được tạo cùng giao dịch với lời mời nên không thể có lời mời mà mất thư. Worker chạy trong API nhận thư bằng `FOR UPDATE SKIP LOCKED`, lỗi tạm thời thì thử lại sau 1, 5 và 30 phút. Mỗi thư được gửi ít nhất một lần: server chết đúng lúc vừa gửi xong thì thư có thể đến hai lần. Xem `api/internal/mail/worker.go`.
- **Đăng nhập** qua Google bằng OAuth, có PKCE, `state` và `nonce`; ứng dụng không giữ mật khẩu. Người dùng được nhận diện bằng mã tài khoản Google, không phải email. Phiên gồm hai token trong cookie httpOnly: access sống 15 phút, refresh dùng một lần rồi đổi cái mới (bỏ không 7 ngày hoặc quá 30 ngày thì phải đăng nhập lại). Refresh token cũ bị dùng lại thì cả phiên bị khóa. Database chỉ lưu hash của token. Riêng token mời qua email nằm trong thư chờ gửi, và bị xóa khi thư gửi xong hoặc bị bỏ. Xem `api/internal/httpapi/auth.go`.
- **Checklist, bình luận, file đính kèm** chỉ được tải khi mở thẻ; dự án chỉ mang số lượng. Người được nhắc lưu bằng mã (`<@id>`) nên đổi tên thì bình luận cũ vẫn đúng. Xem `api/internal/store/details.go` và `web/src/lib/mentions.ts`.
- **File** nằm trong `UPLOAD_DIR`, tối đa 20 MB mỗi file. Chỉ ảnh được hiện trong trình duyệt, loại file đoán từ nội dung; mọi thứ khác chỉ tải về, vì một file HTML mở trên cùng tên miền có thể chạy mã bằng phiên của người xem. Đĩa không nằm trong giao dịch, nên file cần xóa hoặc đang tải lên dở được ghi vào bảng `file_trash` rồi dọn sau. Xem `api/internal/files/files.go`.
- **Thông báo** được tạo cùng giao dịch với việc giao thẻ hay nhắc tên. Thẻ chưa xong được nhắc một lần, từ 8 giờ sáng ngày trước hạn chót. Sau 2 phút chưa đọc thì các thông báo được gộp vào một email; chỉ gửi cho người đã đăng nhập bằng Google, và tắt được trong hồ sơ. Xem `api/internal/notify/notify.go`.
- **Tìm kiếm** (Ctrl+K) quét tiêu đề, mô tả và bình luận ở mọi dự án mình xem được, không cần gõ dấu. PostgreSQL bỏ dấu bằng `unaccent` và tìm bằng chỉ mục trigram (`pg_trgm`), nên từ gõ dở như "khac" cũng ra "khách". Migration tự cài hai extension này; database phải cho phép dùng chúng. Xem `api/internal/store/search.go`.
- **Thanh bên và trang "Dành cho bạn"**: dự án gắn sao và lần mở gần nhất là của riêng từng người, nằm trong bảng `board_shortcuts`. Trang chủ liệt kê thẻ đang giao cho mình, xếp theo hạn chót, và các thẻ mình vừa làm, lấy từ lịch sử hoạt động. Xem `api/internal/store/home.go` và `web/src/components/sidebar.tsx`.
- **Lọc trong dự án** chạy ngay ở trình duyệt vì dự án đã có đủ thẻ, và nằm trên URL nên gửi link được. Kéo thẻ khi đang lọc vẫn tính theo cả các thẻ bị ẩn. Xem `web/src/lib/filter.ts`.
- **Lịch sử** được ghi vào bảng `activity_logs` cùng giao dịch với thay đổi, kèm giá trị cũ và mới. Đọc từng trang theo id của dòng cuối, nên có dòng mới chen vào cũng không bị lặp hay sót. Xem `api/internal/store/activity.go`.
- **Nhãn** do chủ nhóm hoặc quản trị viên tạo sẵn cho từng dự án (menu của dự án → Quản lý nhãn). Trong thẻ, mọi người chỉ chọn nhãn có sẵn.
- **Xóa vĩnh viễn** chỉ áp dụng cho cột và thẻ đã lưu trữ, và chỉ chủ nhóm hoặc quản trị viên làm được. Lịch sử của dự án vẫn giữ tên cột đã xóa; lịch sử riêng của thẻ thì mất theo thẻ.
- **Thống kê**: số thẻ hiện tại tính từ dữ liệu của dự án; số thẻ xong theo tuần và thời gian hoàn thành tính từ lịch sử kéo thẻ vào cột hoàn thành. Dùng trung vị thay cho trung bình để một thẻ bị bỏ quên lâu không kéo lệch con số. Xem `api/internal/store/stats.go`.

## Cấu hình

API đọc biến môi trường hoặc tệp `api/.env`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADDR`, `DATABASE_URL`, `APP_URL`, `UPLOAD_DIR`, `SMTP_ADDR`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `TIMEZONE` (mặc định trong `api/internal/config/config.go`). Web đọc `API_URL` lúc build. Khi `APP_URL` là `https://`, cookie chỉ gửi qua HTTPS và API từ chối chạy nếu thiếu khóa Google.

## Đưa lên mạng

Mọi thứ chạy trên một máy chủ bằng Docker Compose, có HTTPS tự động, sao lưu hằng ngày, và tự cập nhật mỗi khi gộp vào `main`. Hướng dẫn từng bước với AWS: [deploy/README.md](deploy/README.md).

## Lộ trình

- [x] **Giai đoạn 1**: tài khoản, nhóm, dự án, cột, thẻ, kéo thả
- [x] **Giai đoạn 2**
  - [x] mời thành viên, đổi vai trò, xóa nhóm
  - [x] hàng đợi gửi email, tự thử lại
  - [x] thời gian thực và người đang online
  - [x] checklist, bình luận, @nhắc tên, đính kèm file
  - [x] thông báo khi được giao thẻ, được nhắc tên, sắp tới hạn
- [ ] **Giai đoạn 3**
  - [x] tìm kiếm mọi dự án, lọc thẻ trong dự án
  - [x] lịch sử hoạt động của dự án và của từng thẻ
  - [x] thống kê
  - [ ] xem thẻ theo lịch

