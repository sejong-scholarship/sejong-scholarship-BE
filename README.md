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
