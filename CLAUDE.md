# sejong-scholarship-BE

@../sejong-scholarship-docs/guides/agent-rules.md
@AGENTS.md

## 이 레포 규칙

- 스택: NestJS 12 (ESM, 상대 import는 `.js`로 끝남) · **Prisma 6** · PostgreSQL 16 · Vitest · oxlint.
- **Prisma는 6.x 고정.** 7·8로 올리지 않는다 (7에서 오류). Prisma 7 방식(`prisma.config.ts`, `prisma-client` generator, driver adapter)을 쓰지 않는다. `prisma init`이 만들어도 지운다.
- 포트 4000. 로컬 DB: 개발 `sejong_scholarship_dev`, 테스트 `sejong_scholarship_test`. 에이전트가 따로 띄울 때는 다른 포트.
- 테스트·e2e는 테스트 DB로: `DATABASE_URL=postgresql://<user>@localhost:5432/sejong_scholarship_test npm run test:e2e`.
- 다른 작업이 공유 테스트 DB를 같이 쓰면 e2e는 내 임시 DB로: `createdb sejong_scholarship_<작업명>_test` → `DATABASE_URL=postgresql://<user>@localhost:5432/sejong_scholarship_<작업명>_test npx prisma migrate deploy` → 같은 `DATABASE_URL`로 `npm run test:e2e` → 끝나면 그 DB만 `dropdb`. `createTestApp`이 DB 이름에 `_test`가 있는지 검사하므로 이름이 `_test`로 끝나야 한다. 개발 DB 금지.
- 마이그레이션 생성: `prisma migrate dev --create-only`를 **임시 DB**(`createdb sejong_scholarship_<작업명>_test`)에 대고 만들고, 확인 후 그 DB를 지운다. 개발 DB에는 `prisma migrate deploy`만, 전에 `pg_dump -Fc -d sejong_scholarship_dev -f backup.dump`.
- 손으로 넣은 마이그레이션 SQL(부분 고유 인덱스 `collection_runs_source_active_key`, `collection_schedules` 시드, 복합 FK)은 Prisma 스키마에 없다. `notices_current_record_same_notice_fkey`(복합 FK, `auth_hardening`)도 마찬가지다. 새 마이그레이션 SQL에 이것을 지우는 줄이 생기면 빼고, pipeline `tests/sql/` 사본도 같이 갱신한다 (ADR-004).
- 개발 DB 적용은 사용자가 한다: `pg_dump -Fc -d sejong_scholarship_dev -f backup.dump` → `npm run db:deploy`. 에이전트는 테스트 DB에만 `migrate deploy`.
- 관리자 API(`/admin/*`)는 `AdminAuthGuard`(`Authorization: Bearer <관리자 JWT>`) 뒤에 둔다. 로그인은 `POST /admin/auth/login`(`src/admin/auth`), env `ADMIN_USERNAME`·`ADMIN_PASSWORD_HASH`(argon2id, `npm run admin:hash`)·`ADMIN_JWT_SECRET`(학생 `JWT_SECRET`과 다르게) 중 하나라도 없으면 로그인 포함 전부 404, 헤더 없으면 404, 잘못된 토큰은 401. 로그인 실패는 IP당 10분 5회·전체 50회(메모리). 요청자 기록(`requestedBy`)은 JWT 아이디. e2e 계정은 `vitest.config.e2e.ts`의 `test.env`, 토큰은 `test/helpers.ts`의 `adminLogin`. 에러는 `ApiException`(code 포함)으로 던지고 `HttpExceptionFilter`가 `{statusCode, code, message}`로 바꾼다.
- 모든 앱 설정(ValidationPipe 화이트리스트, 예외 필터, Swagger)은 `src/setup-app.ts` 한 곳. main · e2e · openapi 내보내기가 같이 쓴다.
- 엔드포인트를 추가·변경하면 Swagger 데코레이터를 달고 `npm run openapi:export` → `openapi.json` 커밋 (CI가 최신 여부 검사).
- 학생 인증(`src/auth`)·프로필(`src/me`)·공고 조회(`src/scholarships`)·관리자 공고(`src/admin/notices`). 학생 API는 `JwtAuthGuard` + `@CurrentUser()`로만 사용자를 식별한다 (ID를 경로·본문으로 받지 않는다). 이메일은 소문자 저장, 계정 존재 여부를 응답·시간으로 드러내지 않는다.
- 필수 env `JWT_SECRET`·`STUDENT_ID_PEPPER`(각 32자 이상). 그 밖에 `PORTAL_AUTH_ENABLED` · `FR_ORIGIN` · `MAIL_MOCK` · `COOKIE_SECURE` (`.env.example`). 가입 메일 도메인 제한은 없다. 메일은 `MailSender` 인터페이스 뒤에 mock과 SMTP(`@nestjs/mail`, `SMTP_*`)가 있고, 에이전트는 실제 발송을 하지 않는다. `EMAIL_VERIFICATION_ENABLED=false`면 메일 없이 가입·학교 메일 인증이 바로 통과되고(`sju_email`은 비워 둠) 202 응답의 `verificationRequired`가 false.
- 재학생 인증(`src/student-verification`, PRD-008): 포털 로그인은 `PortalAuthenticator` 인터페이스 뒤(`pro-sejongpeia`, **정확한 버전 고정**, 올릴 때는 게시 14일 이상 지난 버전만 + `node_modules` 소스 재감사). 테스트는 가짜 구현만 쓰고 **에이전트는 실제 포털에 로그인하지 않는다**. 포털 비밀번호는 STU-1 처리 안에서만 쓰고 DB·로그·에러·예외 필터 응답·테스트 출력에 남기지 않는다 (DTO는 직렬화 제외, `test/portal-password-leak.e2e-spec.ts`가 검사). 학번은 HMAC 해시만. ME-3·JDG-1·2는 `StudentVerifiedGuard`(403 `STUDENT_NOT_VERIFIED`). 학교 메일 인증 토큰은 `email_verifications.purpose=student_email`. 포털 어댑터는 `authenticateDhc`만 쓰고, 포털 학번 ≠ 입력이면 400. 포털 보호(학번 실패 24h 5회·전체 분당 20회·ACCOUNT_LOCKED 24h 차단·서킷 브레이커)는 `portal-guard.ts`이며 메모리 기반(다중 서버 시 Redis 필요). `sju_email`은 소문자 + `+태그` 제거로 저장·중복 검사, `@sju.ac.kr` 가입 인증 시 자동 재학생 인증. TLS `@SECLEVEL=1`은 포털이 강제(수용), 307/308 리다이렉트 위험은 포털 장악 시에만 의미(수용), `STUDENT_ID_PEPPER`는 백업 필수, 배포에 `NODE_TLS_REJECT_UNAUTHORIZED`·`--tls-min-v1.0` 금지.
- `schemas/profile.v1.schema.json`은 pipeline `schema/profile.v1.schema.json` 사본이다. 원본이 바뀌면 복사해 갱신하고 직접 고치지 않는다. 소득분위·특수자격(`client_only`)은 받지도 저장하지도 않는다.
- e2e 테스트 PDF는 `test/pdf-fixture.ts`가 코드로 만든다. 새 에러 코드는 `src/common/api-exception.ts`와 docs `00-common.md`에 같이 추가한다.
- 매칭·중복수혜 판정 로직은 순수 함수로 두고 pipeline 레포 `fixtures/judgment/*.json`을 테스트 입력으로 쓴다.
- 판정 엔진은 `src/matching/`(순수 함수, Nest·Prisma import 금지). API 연결은 `src/judgments/`(JDG-1·2). 판정 사본(`test/fixtures/`, `data/departments.json`, `schemas/profile.v1.schema.json`)은 pipeline 원본이 바뀌면 다시 복사하고 `npm run fixtures:check -- <pipeline 경로>`로 확인한다 (직접 고치지 않는다). 판정 케이스 20개는 `duplicate`·`expected_amount_krw`·`by_track[].duplicate`까지 검증한다 (`judgment-cases.spec.ts`).
- 중복수혜 판정은 `src/matching/duplicate.ts` 순수 함수(표 기반 테스트 `duplicate.spec.ts`, 모르면 unknown). `Judgment.conditions[].criteria`는 JDG-2의 모든 조건에 내리는 레코드 조건 기준값이다 (JDG-1은 client_side만, override로 기준이 갈려 unknown이면 없음). `duplicatePending`·`resultReason`은 제거됐다. 엔진·계약을 바꾸면 docs도 같이 갱신한다. JDG-1 목록은 경량 응답(`summarizeJudgment`), 상세(JDG-2)만 reason·evidence 전부. any_of는 FR이 멤버 행으로 재합성한다.
- 마감 캘린더(`src/calendar`, CAL-1 `POST /me/calendar.ics`, PRD-007): `ics.ts`는 RFC 5545 순수 함수(외부 라이브러리 없음, `ical.js`는 테스트의 파싱 검증 devDependency만). 날짜만 → 종일(DTEND 다음날), 시각 → UTC `Z`(오프셋 없으면 KST), `end` 없는 단계 생략, VALARM은 `is_deadline` 단계만(3일 전·당일 09:00 KST 절대 시각, 시각 포함 마감이 09:00 이하면 당일 알림은 1시간 전), UID 단계 순서 무관(`{공고id}-deadline@…` / `{공고id}-step-{단계명 SHA-1 8자}@…`), SEQUENCE=구조화 버전, 시각 일정은 DTEND 없음. 게시 공고만(select 최소), 나머지는 `X-Skipped-Count`. CORS `exposedHeaders`에 두 헤더 추가.
- `@nestjs/observe`(외부 관측 서비스)는 쓰지 않는다. `nest` 생성기가 다시 넣으면 지운다.

- 배포는 `deploy/`(OCI 서버의 Docker Compose, `deploy/README.md`). 마이그레이션에 쓰므로 `prisma`는 dependencies에 둔다. 새 필수 env는 `deploy/compose.yml`과 `deploy/.env.example`에도 넣는다.

## 명령

| 할 일 | 명령 |
|---|---|
| 설치 | `npm ci` (postinstall에서 `prisma generate`) |
| 개발 서버 | `npm run start:dev` → http://localhost:4000/health · /docs |
| 단위 테스트 | `npm test` |
| e2e | `npm run test:e2e` (테스트 DB) |
| 린트 · 타입 | `npm run lint` · `npm run typecheck` |
| 마이그레이션 적용 | `npm run db:deploy` |
| 판정 입력 사본 검사 | `npm run fixtures:check -- <pipeline 경로>` |
| API 스펙 | `npm run openapi:export` |
