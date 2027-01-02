#!/bin/bash
# Chuẩn bị một máy Ubuntu mới để chạy Task Board. Chạy lại nhiều lần cũng không sao.
set -euo pipefail

repo=https://github.com/Lexuanlong152/task_board.git
dir=/opt/taskboard

[ "$(id -u)" -ne 0 ] || { echo "Chạy bằng người dùng thường (ubuntu), không phải root." >&2; exit 1; }

echo "== RAM ảo 2 GB, để máy 1 GB RAM không bị hết bộ nhớ"
if [ ! -f /swapfile ]; then
	sudo fallocate -l 2G /swapfile
	sudo chmod 600 /swapfile
	sudo mkswap /swapfile > /dev/null
	echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab > /dev/null
	sudo swapon /swapfile
fi

echo "== Docker"
if ! command -v docker > /dev/null; then
	curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER"

echo "== Mã nguồn ở $dir"
if [ ! -d "$dir/.git" ]; then
	sudo install -d -o "$USER" -g "$USER" "$dir"
	git clone --quiet --branch main "$repo" "$dir"
fi
cd "$dir/deploy"
mkdir -p backups && chmod 700 backups

if [ ! -f .env ]; then
	echo "== Cấu hình (dán rồi nhấn Enter; mật khẩu không hiện ra khi dán)"
	read -rp "Tên miền, ví dụ ten.duckdns.org: " domain
	read -rp "Google Client ID: " google_id
	read -rsp "Google Client secret: " google_secret; echo
	read -rp "Địa chỉ Gmail để gửi thư (bỏ trống nếu chưa cần): " gmail
	gmail_password=""
	[ -z "$gmail" ] || { read -rsp "Mật khẩu ứng dụng Gmail: " gmail_password; echo; }
	domain=${domain#https://}; domain=${domain%%/*}
	umask 077
	cat > .env <<ENV
DOMAIN='$domain'
DB_PASSWORD='$(openssl rand -hex 24)'
GOOGLE_CLIENT_ID='$google_id'
GOOGLE_CLIENT_SECRET='$google_secret'
SMTP_ADDR='${gmail:+smtp.gmail.com:587}'
SMTP_USER='$gmail'
SMTP_PASSWORD='${gmail_password// /}'
MAIL_FROM='$gmail'
IMAGE_TAG=latest
ENV
fi
domain=$(sed -n "s/^DOMAIN='\(.*\)'$/\1/p" .env)

echo "== Khóa SSH cho GitHub Actions"
# "restrict" và command=: ai có khóa này cũng chỉ ra lệnh deploy được, không vào được máy chủ.
install -d -m 700 ~/.ssh
touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
key=$(mktemp -d)
trap 'rm -rf "$key"' EXIT
ssh-keygen -q -t ed25519 -N '' -C taskboard-deploy -f "$key/id"
sed -i '/ taskboard-deploy$/d' ~/.ssh/authorized_keys # khóa cũ hết hiệu lực
echo "command=\"$dir/deploy/deploy.sh\",restrict $(cat "$key/id.pub")" >> ~/.ssh/authorized_keys

cat <<DONE

Xong. Vào GitHub → Settings → Secrets and variables → Actions và điền:

Tab Variables:
  DEPLOY_HOST         $domain
  DEPLOY_USER         $USER
  DEPLOY_KNOWN_HOSTS  $domain $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)

Tab Secrets, chép cả dòng BEGIN và END. Khóa này chỉ hiện một lần; lỡ mất thì chạy lại setup.sh:
  DEPLOY_SSH_KEY
$(cat "$key/id")

Rồi vào tab Actions → Deploy → Run workflow.
DONE
