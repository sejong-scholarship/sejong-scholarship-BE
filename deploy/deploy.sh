#!/usr/bin/env bash
# 서버에서 실행: 백업 → 새 이미지 받기 → 마이그레이션 → 재시작 → 상태 확인
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p -m 700 backups

docker compose pull --quiet db caddy be
if [ -n "$(docker compose ps -q db)" ]; then ./backup.sh; fi
docker compose run --rm migrate
docker compose up -d --wait --wait-timeout 180
docker compose ps
