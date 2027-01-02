# Đưa Task Board lên mạng

```
Trình duyệt ──https──> Caddy ──┬── /api/* ──> API (Go) ──> PostgreSQL
                               └── còn lại ─> Web (Next.js)
```

Cả năm container chạy trên một máy chủ nhỏ. Ảnh Docker được GitHub Actions đóng gói sẵn nên máy chủ 1 GB RAM là đủ. Làm theo thứ tự dưới đây, khoảng một tiếng cho lần đầu.

## 1. Đưa code lên nhánh `main`

Trên GitHub, mở pull request từ `develop` vào `main` rồi gộp. Workflow **Deploy** sẽ chạy test rồi dừng, vì chưa biết máy chủ ở đâu. Đúng như mong đợi.

## 2. Tạo máy chủ trên AWS

1. Ở góc trên bên phải chọn vùng **Singapore (ap-southeast-1)**.
2. Vào **EC2 → Launch instance**:
   - Ảnh hệ điều hành: **Ubuntu Server 24.04 LTS**, kiến trúc **64-bit (x86)**. Không chọn Arm, vì ảnh Docker chỉ đóng gói cho x86.
   - Loại máy: **t3.micro**, hoặc bất kỳ loại x86 nào ghi *Free tier eligible*.
   - Key pair: **Create new key pair**, lưu tệp `.pem` ở nơi an toàn. Mất tệp này là không vào được máy chủ.
   - Network: bật **Allow SSH traffic from Anywhere**, **Allow HTTPS**, **Allow HTTP**. SSH phải mở cho mọi nơi vì GitHub Actions không có địa chỉ cố định; máy chủ chỉ nhận khóa, không nhận mật khẩu.
   - Ổ đĩa: 20 GB, gp3.
3. Vào **Elastic IPs → Allocate**, rồi **Associate** với máy vừa tạo. Không làm bước này thì mỗi lần tắt bật máy là đổi địa chỉ.
4. Vào **Billing → Budgets**, tạo một ngân sách để nhận email khi sắp tốn tiền.

Tài khoản mới theo gói Free plan có credit dùng trong tối đa 6 tháng. Hết hạn mà không nâng cấp thì AWS dừng tài khoản, và xóa dữ liệu sau 90 ngày; xem [Chuyển sang máy khác](#chuyển-sang-máy-khác).

## 3. Lấy tên miền miễn phí

Google không cho đăng nhập qua địa chỉ IP, nên cần một cái tên.

1. Mở [duckdns.org](https://www.duckdns.org), đăng nhập, tạo một tên, ví dụ `ten-cua-ban`.
2. Ở ô **current ip** điền Elastic IP rồi bấm **update ip**.
3. Kiểm tra: `nslookup ten-cua-ban.duckdns.org` phải ra đúng địa chỉ đó.

## 4. Cho Google biết địa chỉ mới

Trong [Google Cloud Console](https://console.cloud.google.com/auth/clients):

1. **Clients** → mở client đang dùng → thêm vào **Authorized redirect URIs**: `https://ten-cua-ban.duckdns.org/api/auth/google/callback`. Giữ lại dòng localhost để vẫn chạy được trên máy mình.
2. **Audience → Publish app**, để ai cũng đăng nhập được thay vì chỉ các test user.

## 5. Chuẩn bị máy chủ

Trên PowerShell:
15.134.250.122
```powershell
ssh -i duong-dan\toi\khoa.pem ubuntu@ten-cua-ban.duckdns.org
```

Nếu báo *UNPROTECTED PRIVATE KEY FILE* thì chạy `icacls khoa.pem /inheritance:r /grant:r "$($env:USERNAME):R"` rồi thử lại.

Trên máy chủ:

```bash
curl -fsSLO https://raw.githubusercontent.com/Lexuanlong152/task_board/main/deploy/setup.sh
bash setup.sh
```

Script hỏi tên miền, khóa Google và Gmail. Dùng lại các giá trị trong `api/.env` trên máy bạn. Nó tự tạo mật khẩu database, cài Docker và thêm RAM ảo.

## 6. Nối GitHub với máy chủ

Cuối `setup.sh` có in ra ba biến và một khóa. Trên GitHub vào **Settings → Secrets and variables → Actions** và điền đúng như vậy. Khóa này chỉ ra lệnh cập nhật được, không mở được máy chủ.

Vào **Actions → Deploy → Run workflow**, chọn nhánh `main`. Xong thì mở `https://ten-cua-ban.duckdns.org`.

Từ nay mỗi lần gộp vào `main` là máy chủ tự cập nhật, sau khi mọi test đều qua.

## Việc hay làm

Trên máy chủ, trong `/opt/taskboard/deploy`. Nếu vừa chạy `setup.sh` xong thì thoát ra rồi `ssh` vào lại, không thì lệnh `docker` báo *permission denied*.

```bash
docker compose ps                   # cái gì đang chạy
docker compose logs -f api          # xem log
nano .env && docker compose up -d   # đổi cấu hình
```

### Sao lưu

Database được chép ra `/opt/taskboard/deploy/backups` mỗi ngày và trước mỗi lần cập nhật, giữ 14 ngày. Các bản này **nằm cùng máy chủ**, nên thỉnh thoảng hãy tải về máy mình. Mở `cmd` (PowerShell làm hỏng tệp nhị phân khi dùng `>`):

```bat
ssh -i khoa.pem ubuntu@TEN-MIEN "cd /opt/taskboard/deploy && docker compose exec -T db pg_dump -U taskboard -Fc taskboard" > taskboard.dump
ssh -i khoa.pem ubuntu@TEN-MIEN "cd /opt/taskboard/deploy && docker compose exec -T api tar -C /data/uploads -c ." > uploads.tar
```

### Khôi phục

Thao tác này **thay toàn bộ** dữ liệu đang có bằng dữ liệu trong bản sao lưu:

```bash
docker compose stop api
docker compose exec -T db dropdb -U taskboard --force taskboard
docker compose exec -T db createdb -U taskboard taskboard
docker compose exec -T db pg_restore -U taskboard -d taskboard --exit-on-error < taskboard.dump
docker compose up -d --wait
docker compose exec -T api tar -C /data/uploads -x < uploads.tar   # file đính kèm và ảnh đại diện
```

Bản do máy chủ tự lưu thuộc về root: thay dòng `pg_restore` bằng `sudo cat backups/TEN-BAN.dump | docker compose exec -T db pg_restore -U taskboard -d taskboard --exit-on-error`.

### Chuyển sang máy khác

Tải hai tệp sao lưu về, làm lại bước 2, 3 và 5 trên máy mới, cập nhật các biến ở bước 6, chạy Deploy, rồi chép hai tệp lên và khôi phục.

## Khi có lỗi

| Hiện tượng | Kiểm tra |
|---|---|
| Trình duyệt báo lỗi chứng chỉ hoặc không vào được | `docker compose logs caddy`. Thường do DuckDNS chưa trỏ đúng IP, hoặc Security Group chưa mở cổng 80 và 443 |
| Google báo `redirect_uri_mismatch` | Địa chỉ ở bước 4 phải giống từng ký tự, có `https://` |
| Deploy báo `Host key verification failed` | `DEPLOY_KNOWN_HOSTS` sai hoặc đã đổi máy; chạy lại `setup.sh` |
| Email không tới | `docker compose logs api`, và xem `SMTP_*` trong `.env` |
