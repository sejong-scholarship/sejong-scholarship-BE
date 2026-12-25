#!/usr/bin/env bash
# DB 백업. 서버에 14일 보관하고, BACKUP_UPLOAD_URL이 있으면 서버 밖에도 올린다.
# 가입 메일과 비밀번호 해시가 들어 있으므로 버킷은 비공개로 둔다.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p backups

file="backups/$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.tmp"' EXIT
docker compose exec -T db pg_dump -U sejong -Fc sejong_scholarship > "$file.tmp"
mv "$file.tmp" "$file"
find backups -name '*.dump' -mtime +14 -delete
echo "백업: $file ($(du -h "$file" | cut -f1))"

url=$(sed -n 's/^BACKUP_UPLOAD_URL=//p' .env)
if [ -n "$url" ]; then
  # URL 자체가 비밀이라 프로세스 목록에 보이지 않게 표준입력으로 넘긴다
  printf 'url = "%s%s"\n' "$url" "$(basename "$file")" | curl -fsS --retry 3 -T "$file" -K -
  echo '업로드 완료'
fi
