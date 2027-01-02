#!/bin/sh
# Chép database ra /backups. "once": một bản ngay bây giờ; "daily": mỗi ngày một bản.
set -eu

dump() {
	file="/backups/taskboard-$(date +%Y%m%d-%H%M%S).dump"
	# Ghi ra tên tạm trước, nên file .dump nào cũng là bản đầy đủ.
	PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -h db -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > "$file.tmp"
	mv "$file.tmp" "$file"
	echo "đã lưu $file"
	# Chỉ dọn bản cũ sau khi có bản mới, nên sao lưu hỏng nhiều ngày cũng không mất bản cuối cùng.
	find /backups -name "taskboard-*" -mtime +"${KEEP_DAYS:-14}" -delete
}

umask 077
case "${1:-once}" in
once) dump ;;
daily)
	trap 'exit 0' TERM
	while true; do
		dump || echo "sao lưu thất bại, sẽ thử lại vào lần sau" >&2
		sleep 86400 & wait $!
	done
	;;
esac
