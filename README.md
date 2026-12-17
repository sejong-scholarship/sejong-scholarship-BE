# sejong-scholarship-BE

API 서버 · 매칭 엔진 · 중복수혜 판정 (NestJS + Prisma 6 + PostgreSQL)

설계 문서는 [sejong-scholarship-docs](https://github.com/sejong-scholarship/sejong-scholarship-docs)를 참고한다. API 스펙은 이 레포의 `openapi.json`(코드에서 생성)이 기준이다.

## 시작하기

```bash
createdb sejong_scholarship_dev
createdb sejong_scholarship_test
cp .env.example .env          # DATABASE_URL의 USER를 본인 계정으로
npm ci
npm run db:deploy
npm run start:dev             # http://localhost:4000/health · http://localhost:4000/docs
```

## 관리자 API (수집 실행)

`/admin/*`는 요청 헤더 `x-admin-token`이 `.env`의 `ADMIN_TOKEN`과 같을 때만 열린다 (ADR-007 임시). 틀리거나 없거나 `ADMIN_TOKEN`이 비어 있으면 404.

```bash
echo "ADMIN_TOKEN=$(openssl rand -hex 32)" >> .env   # 값은 커밋하지 않는다
curl -i -H "x-admin-token: <ADMIN_TOKEN>" http://localhost:4000/admin/session   # 204면 정상
```

Swagger(`/docs`)에서는 Authorize에 같은 키를 넣는다. 수집 자체는 pipeline 워커가 `collection_runs` 대기열을 보고 실행한다 (ADR-010).

## 개발 DB에 마이그레이션 적용

개발 DB(`sejong_scholarship_dev`)에는 백업 후 `migrate deploy`만 쓴다 (`migrate dev`·`reset` 금지).

```bash
pg_dump -Fc -d sejong_scholarship_dev -f backup.dump
npm run db:deploy
```

## 명령

| 할 일 | 명령 |
|---|---|
| 단위 테스트 | `npm test` |
| e2e (테스트 DB) | `DATABASE_URL=postgresql://USER@localhost:5432/sejong_scholarship_test npm run test:e2e` |
| 린트 · 타입 검사 | `npm run lint` · `npm run typecheck` |
| API 스펙 생성 | `npm run openapi:export` → `openapi.json` 커밋 |

## 브랜치

- `main`: 배포 기준
- `develop`: 기본 · 통합 브랜치
- 기능 작업은 `develop`에서 `feat/*` `fix/*` 브랜치를 만들어 PR로 머지한다 (GitHub Flow).
