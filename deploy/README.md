# 배포

브라우저 → Vercel(FR) → `/api/*` → OCI 서버의 Caddy(HTTPS) → BE → PostgreSQL.
서버로 직접 들어온 요청은 `/health`만 빼고 403이다 (Vercel이 붙이는 `X-Origin-Secret`이 있어야 통과).

수집 워커(pipeline)와 라벨링 도구는 이 서버에 올리지 않는다. 메모리가 1GB다.

## 처음 한 번

1. **이미지:** 배포 기준은 `main`이다. `develop` → `main` PR을 머지하면 GitHub Actions의 `Image`가 이미지를 올린다. 처음 올라간 패키지는 비공개일 수 있으니 GitHub 패키지 설정에서 공개로 바꾸거나 서버에서 `docker login ghcr.io`를 한다.
2. **방화벽:** OCI 보안 목록의 수신 규칙에 TCP 80, 443을 연다. 22는 본인 IP만 허용한다. 공인 IP는 예약된 IP로 바꾼다.
3. **파일:** 이 폴더를 서버로 복사하고 `.env`를 채운다.
   ```bash
   scp -i ~/.ssh/sejong_oci -r deploy ubuntu@<서버>:sejong
   ssh -i ~/.ssh/sejong_oci ubuntu@<서버>
   cd sejong && cp .env.example .env && chmod 600 .env && nano .env
   ```
4. **실행:** `./deploy.sh`
5. **Vercel:** FR 레포를 연결하고 Production Branch가 `main`인지 확인한다. Production 환경변수 `BE_ORIGIN`(`https://<DOMAIN>`)과 `ORIGIN_SECRET`(서버 `.env`와 같은 값)을 넣어 배포한다. 정해진 화면 주소를 서버 `.env`의 `FR_ORIGIN`에 적고 `./deploy.sh`를 다시 실행한다.
6. **백업:** 매일 04:00(KST) 실행을 등록한다. 서버 시간대가 UTC라 19시다.
   ```bash
   (crontab -l 2>/dev/null; echo '0 19 * * * $HOME/sejong/backup.sh >> $HOME/sejong/backups/backup.log 2>&1') | crontab -
   ```
   서버가 회수되면 서버 안의 백업도 사라진다. OCI Object Storage에 비공개 버킷을 만들고, 객체 쓰기만 허용하는 사전 인증 요청 URL을 `BACKUP_UPLOAD_URL`에 넣는다. 만료일을 확인한다.

## 평소

| 할 일 | 명령 (서버의 `~/sejong`) |
|---|---|
| 새 버전 배포, `.env` 변경 반영 | `./deploy.sh` |
| 이 폴더의 파일이 바뀌었을 때 | 내 컴퓨터에서 `scp -i ~/.ssh/sejong_oci deploy/* ubuntu@<서버>:sejong/` → 서버에서 `./deploy.sh && docker compose restart caddy` |
| 로그 | `docker compose logs -f --tail 100 be` |
| 메모리 | `docker stats --no-stream` |
| 백업 | `./backup.sh` |
| 메일 인증 끄기 | `.env`에서 `EMAIL_VERIFICATION_ENABLED=false` → `./deploy.sh` |

## 되돌리기

`.env`의 `BE_TAG`에 이전 커밋 SHA를 넣고 `docker compose up -d --wait be`를 실행한다. `deploy.sh`는 쓰지 않는다. DB 마이그레이션은 되돌아가지 않으므로 이전 코드가 새 스키마에서 도는지 먼저 확인한다.

DB 복원은 **현재 데이터를 덮어쓴다.** 먼저 `./backup.sh`를 실행한다.

```bash
docker compose stop be
docker compose exec -T db pg_restore -U sejong -d sejong_scholarship --clean --if-exists --single-transaction < backups/<파일>.dump
docker compose up -d --wait be
```
