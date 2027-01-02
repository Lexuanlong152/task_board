#!/bin/bash
# GitHub Actions gọi qua SSH: ssh <máy chủ> <mã commit>, token đọc ảnh Docker đưa vào stdin.
# Khóa SSH của Actions chỉ chạy được đúng tệp này, xem setup.sh.
set -euo pipefail

# Nằm trong hàm để bash đọc hết tệp trước khi chạy, vì git reset bên dưới có thể thay chính tệp này.
main() {
	local sha="${SSH_ORIGINAL_COMMAND:-${1:-}}" token=""
	[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo "mã commit không hợp lệ" >&2; exit 1; }
	[ -t 0 ] || IFS= read -r token || true

	cd "$(dirname "$(readlink -f "$0")")"
	exec 9> .deploy.lock
	flock -w 300 9

	git fetch --quiet origin main
	git merge-base --is-ancestor "$sha" origin/main || { echo "commit không nằm trên main" >&2; exit 1; }
	git reset --quiet --hard "$sha"

	# Đăng nhập vào thư mục tạm, xong là xóa, nên token không nằm lại trên máy chủ.
	export IMAGE_TAG="$sha"
	if [ -n "$token" ]; then
		login=$(mktemp -d)
		trap 'rm -rf "$login"' EXIT
		echo "$token" | DOCKER_CONFIG="$login" docker login ghcr.io -u github --password-stdin > /dev/null
		for app in api web; do DOCKER_CONFIG="$login" docker pull --quiet "${IMAGE_PREFIX:-ghcr.io/lexuanlong152/task_board}/$app:$sha"; done
	fi

	# Bản mới có thể đổi cấu trúc database, nên sao lưu trước. Lần đầu thì chưa có gì để lưu.
	if [ -n "$(docker compose ps -q --status running backup)" ]; then
		docker compose exec -T backup sh /scripts/backup.sh once
	fi
	docker compose up -d --wait --wait-timeout 180 --remove-orphans
	docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
	sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$sha/" .env
	docker image prune -af --filter "until=168h" > /dev/null
	echo "đang chạy $sha"
}
main "$@"
exit
