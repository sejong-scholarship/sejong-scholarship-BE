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

`/admin/*`는 관리자 아이디·비밀번호로 로그인해 받은 JWT(`Authorization: Bearer ...`, 8시간)로만 열린다 (ADR-007). `.env`에 `ADMIN_USERNAME` · `ADMIN_PASSWORD_HASH` · `ADMIN_JWT_SECRET`이 모두 있어야 하고, 하나라도 비면 로그인 포함 `/admin/*` 전체가 404. `Authorization` 헤더가 없어도 404, 잘못되거나 만료된 토큰은 401.

```bash
npm run admin:hash    # 비밀번호를 표준입력으로 받아 argon2id 해시 출력 (입력은 화면에 안 보인다)
# .env: ADMIN_USERNAME=<아이디>
#       ADMIN_PASSWORD_HASH='<위 해시>'   (작은따옴표 필수: $ 문자)
#       ADMIN_JWT_SECRET=$(openssl rand -hex 32)   # 학생 JWT_SECRET과 달라야 한다
curl -s -X POST http://localhost:4000/admin/auth/login -H 'content-type: application/json' \
  -d '{"username":"<아이디>","password":"<비밀번호>"}'   # → { accessToken, expiresIn, username }
curl -i -H "Authorization: Bearer <accessToken>" http://localhost:4000/admin/auth/me   # 200
```

Swagger(`/docs`)에서는 로그인 응답의 `accessToken`을 Authorize에 넣는다. 수집 자체는 pipeline 워커가 `collection_runs` 대기열을 보고 실행한다 (ADR-010).

## 학생 인증 · 프로필 · 공고 API

- `.env`에 `JWT_SECRET`(32자 이상, `openssl rand -hex 32`)이 있어야 서버가 뜬다. `STUDENT_ID_PEPPER`(32자 이상, 필수 — 학번 HMAC 키)도 필요하다. 나머지(`PORTAL_AUTH_ENABLED` · `FR_ORIGIN` · `MAIL_MOCK` · `COOKIE_SECURE`)는 `.env.example` 참고. 가입은 아무 메일로 가능하다.
- 로컬에서는 `MAIL_MOCK=true`라 인증 메일 대신 **서버 로그**에 `[MAIL_MOCK] ... 인증 링크: http://localhost:5173/verify-email?token=...`이 찍힌다. 토큰과 가입할 때 정한 비밀번호를 `POST /auth/verify-email {token, password}`로 보내면 인증된다. 실제로 보내려면 `MAIL_MOCK=false`로 두고 SMTP 값을 채운다 (`.env.example` 참고).
- access JWT는 15분, refresh는 `sjs_refresh` 쿠키(HttpOnly·SameSite=Lax·Path=`REFRESH_COOKIE_PATH`, 14일)로 매번 교체된다. FR이 `/api` 프록시를 쓰는 구조라 Path 기본값은 `/api/auth`, BE를 직접 호출하는 환경이면 `/auth`로 지정한다 (쿠키 Path는 브라우저가 보는 URL 기준). 요청 제한은 서버 메모리라 인스턴스가 여러 대면 공유 저장소가 필요하다. 프록시 뒤에서는 `TRUST_PROXY_HOPS`(프록시 개수, 정수, 기본 0)를 맞춰야 IP 기준 제한이 제대로 동작한다 (`trust proxy`에 `true`는 쓰지 않는다). 개수를 잘못 잡으면 모든 요청이 한 IP로 묶이거나 IP를 위조당한다. `NODE_ENV=production`에서는 `MAIL_MOCK=true`이거나 (`FR_ORIGIN`이 https인데 `COOKIE_SECURE=false`)이면 시작하지 않는다.
- CORS는 `FR_ORIGIN` 하나만 쿠키 포함으로 허용한다.
- 프로필 검증용 JSON Schema: `schemas/profile.v1.schema.json`은 pipeline 레포 `schema/profile.v1.schema.json`의 **사본**이다 (원본은 pipeline, 여기서 고치지 않는다). 서버는 `client_only`를 뺀 형태로 검증하고, `client_only`·소득분위·특수자격 키가 있으면 400 `SENSITIVE_FIELD_REJECTED`.
- 관리자 공고 등록(`POST /admin/notices`)은 multipart로 PDF 최대 3개(각 20MB, `%PDF-` 확인)를 받아 텍스트만 추출해 저장한다. 원본 PDF는 저장하지 않는다.

## 재학생 인증 (PRD-008)

- 가입은 아무 메일, **프로필 저장(ME-3)·맞춤 판정(JDG-1·2)은 재학생 인증 후**(403 `STUDENT_NOT_VERIFIED`). 인증은 둘 중 하나: ① 포털 인증 `POST /me/student-verification/portal {studentId, password}` ② 학교 메일 `POST /me/student-verification/email {sjuEmail}`(`@sju.ac.kr`만) → 링크 → `POST /me/student-verification/email/confirm {token}`. 상태는 `GET /me`의 `studentVerification`.
- 포털 인증은 비공식 라이브러리 `pro-sejongpeia`(버전 **고정**, 게시 14일 이상 지난 것만 올린다)로 세종대 포털에 1회 로그인한다. 라이브러리는 `PortalAuthenticator` 인터페이스 뒤에 있고 테스트·e2e는 가짜 구현을 쓴다 (실제 포털에는 요청하지 않는다). 포털 비밀번호는 그 요청 안에서만 쓰고 DB·로그·에러 응답에 남기지 않는다. 학번은 `HMAC-SHA256(STUDENT_ID_PEPPER, 학번)`으로만 저장하고 이름·연락처는 저장하지 않는다. 요청 제한은 사용자 5회·학번 3회·IP 20회(10분, 실패도 차감, 포털 계정 잠금 방지)에 더해 학번(해시)당 **실패** 24시간 5회, 포털 요청 전체 분당 20회, 포털이 `ACCOUNT_LOCKED`를 주면 그 학번 24시간 차단(403 `PORTAL_ACCOUNT_LOCKED`), 서킷 브레이커(연속 `PORTAL_UNAVAILABLE` 5회 → 5분간 STU-1 즉시 503)가 있다. **모두 프로세스 메모리 기반**이라 서버를 재시작하면 초기화되고 서버가 여러 대면 한도가 대수만큼 늘어난다 — 여러 대로 늘리기 전에 공유 저장소(Redis 등)로 옮긴다. `PORTAL_AUTH_ENABLED=false`면 503.
- 포털 어댑터는 라이브러리의 `authenticateDhc`(로그인 + classic 학생 정보)만 쓴다 (SIS·포털 메인·연락처 조회 없음). 포털이 돌려준 학번이 입력과 다르면 400 `PORTAL_AUTH_FAILED`, 같으면 포털 값으로 해시한다. `@sju.ac.kr`로 가입해 메일 인증을 마치면 재학생 인증(`sju_email`)도 자동으로 된다. `sju_email`은 소문자 + `+태그` 제거 값으로 저장·중복 검사한다.
- **보안 운영 메모**
  - 포털 서버가 약한 TLS만 받아 라이브러리가 `@SECLEVEL=1`을 강제한다 (포털 쪽 한계). 인증서 검증은 켜져 있다 (`sslVerification: true`, 단위 테스트가 고정).
  - 라이브러리는 307/308 리다이렉트를 따라갈 수 있어, 포털이 장악되면 POST 본문(비밀번호)이 다른 곳으로 갈 수 있다. 포털 장악 시에만 의미 있는 위험이라 **수용**한다.
  - `STUDENT_ID_PEPPER`를 잃어버리면 저장된 학번 해시를 비교할 수 없다 (같은 학번 중복 차단이 깨진다). 안전한 곳에 **백업**하고 바꾸지 않는다.
  - 배포 환경에 `NODE_TLS_REJECT_UNAUTHORIZED=0`과 `--tls-min-v1.0`(Node 옵션)을 **절대 설정하지 않는다** — 전체 TLS 검증·최소 버전을 약화시킨다.
- 기존 `@sju.ac.kr` 인증 계정은 마이그레이션(`student_verification`)에서 학교 메일 방식으로 인증 처리된다.
- 학교 메일 인증 링크는 `{FR_ORIGIN}/verify-student-email?token=...` (가입 확인 링크 `/verify-email`과 별개). `MAIL_MOCK=true`면 서버 로그에 찍힌다.

## 맞춤 판정 (자격요건 판정 엔진)

- 판정 엔진은 `src/matching/`의 **순수 함수 모듈**이다 (Nest·Prisma 의존 없음). `judgeRecord(record, profile, { now, departments })`가 공고 레코드(스키마 v1)와 프로필로 조건별 `met|unmet|unknown|client_side` + 학생용 `reason` 한 줄 + 공고 결과(`eligible|check_needed|ineligible|needs_client`)를 낸다. 나이·마감은 주입한 `now` 기준이다. 규칙은 docs `eligibility-schema-v1.md` §5·§6.
- API: `GET /me/judgments`(JDG-1, 게시 공고 전체), `GET /me/judgments/:scholarshipId`(JDG-2). 서버에 저장된 프로필로 판정하고 프로필이 없으면 404 `PROFILE_NOT_FOUND`. `src/judgments/`가 DB(id·record만 select)와 엔진을 잇는다.
- JDG-2는 모든 조건에 `criteria`(레코드 조건의 기준값, evidence 제외, override 반영)를 내린다. JDG-1은 `client_side` 조건의 `criteria`만. `income`·`special_status`는 서버가 `client_side`로 남기고 기준값을 `criteria`로 같이 내린다 (`{basis, max}` · `{any_of}`). 브라우저가 소득분위·특수자격으로 마저 판정한다. `criteria`는 최종학년·5년제 override를 반영한 실효 기준값이고, 여부를 몰라 기준이 갈리면 `client_side`가 아니라 `unknown`이다.
- **any_of는 FR이 항상 멤버 행으로 재합성한다.** 묶음 행(`type: any_of`)의 state는 멤버 상태의 합성이라, 멤버에 `unknown`과 `client_side`가 섞이면 묶음은 `client_side`가 되어 `unknown`이 가려진다. 브라우저는 묶음 행이 아니라 `conditions[i].any_of[g][k]` 멤버 행으로 다시 판정·합성한다.
- 학기 규칙: 직전·직직전 학기는 대상 학기 바로 앞 정규학기부터 거슬러 올라가며 휴학(`on_leave`)만 건너뛰고, 행이 없거나 성적이 빈 `enrolled` 행을 만나면 `unknown`. 같은 정규학기 행이 중복이거나 대상 학기(`target_term`)가 없으면 학기·학년 조건은 `unknown`. 프로필 `grade_level`은 "기준 학기 R(프로필 최근 학기의 다음 정규학기)의 학년"이고 공고 대상 학기 학년 = grade_level + (R 다음~대상 학기의 1학기 수).
- 중복수혜 판정(`src/matching/duplicate.ts`, spec §7 "판정 세부"): 트랙마다 `duplicate {result: ok|reduced|conflict|unknown, expectedAmountKrw, originalAmountKrw, reasons, affectsExisting}`를 계산하고 대표 트랙(가장 좋은 결과)의 값을 `Judgment.duplicate`로 내린다. 최종 결과는 `conflict`→`ineligible`, `unknown`→(ineligible 아니면) `check_needed`, `reduced`·`affectsExisting`은 경고만. 이미 받는 장학금(`receipts[].scholarship_id`)이 게시 공고면 그 공고 규칙으로 양방향 검사한다(레코드는 JDG-2에서 한 번에 조회, JDG-1은 이미 읽은 목록 재사용). JDG-1은 `duplicate.result`·`affectsExistingCount`만. 3주차 임시 보호(`duplicatePending`·`resultReason`)는 제거했다. 모르면 `unknown`: 등록금·금액 미입력, 수혜 성격 `mixed`·`unknown`, 이름 부분 일치, 규칙 없는 공고에 같은 학기 수혜.
- JDG-1 목록은 경량(조건 path·type·state·criteria, `selfChecksCount`·`unparsedCount`)이고 근거·사유 문장은 JDG-2에서만 준다. 응답은 gzip 압축(`compression`). 프로필 저장은 같은 정규학기 중복 행·미등록 학과 코드를 400 `VALIDATION_FAILED`로 거부한다.
- 판정 테스트 입력은 pipeline 레포의 사본이다 (`test/fixtures/`, `data/departments.json`, `schemas/profile.v1.schema.json`). 출처·복사 시점은 `test/fixtures/README.md`. 원본과 같은지 확인: `npm run fixtures:check -- <pipeline 레포 경로>`.

## 마감 캘린더 (CAL-1)

`POST /me/calendar.ics` `{scholarshipIds: uuid[] (1~200)}` — Bearer + 재학생 인증. 게시된 공고만 `.ics`(`text/calendar; charset=utf-8`, `attachment; filename="sejong-scholarships.ics"`)로 내리고, 게시되지 않았거나 없는 id는 건너뛴다 (`X-Skipped-Count`). 일정 단계(`end` 있는 것)마다 VEVENT 하나(날짜만이면 종일·DTEND 다음날, 시각이 있으면 DTEND 없이 길이 0), `is_deadline` 단계에만 알림 2개(3일 전·당일 09:00 KST). UID는 단계 순서와 무관하게 마감 단계 `{공고id}-deadline@sejong-scholarship`, 그 밖은 `{공고id}-step-{단계명 SHA-1 8자}@…`(같은 이름은 `-2`…)이고 `SEQUENCE`는 공고의 현재 구조화 버전. 줄 접기는 `\x` 이스케이프를 쪼개지 않는다. `/me/*`·`/auth/*`·`/admin/*` 응답(에러 포함)에는 `Cache-Control: no-store`·`Pragma: no-cache`. 생성기는 외부 라이브러리 없는 순수 함수 `src/calendar/ics.ts`. 계약: docs `tech/api/calendar.md`.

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
| e2e (임시 DB, 다른 작업과 공유 DB를 쓰지 않을 때) | `createdb sejong_scholarship_<작업명>_test` → `DATABASE_URL=… npx prisma migrate deploy` → `DATABASE_URL=… npm run test:e2e` → `dropdb sejong_scholarship_<작업명>_test` (`createTestApp`이 DB 이름의 `_test`를 검사한다) |
| 린트 · 타입 검사 | `npm run lint` · `npm run typecheck` |
| 판정 입력 사본 검사 | `npm run fixtures:check -- <pipeline 레포 경로>` |
| API 스펙 생성 | `npm run openapi:export` → `openapi.json` 커밋 |

## 브랜치

- `main`: 배포 기준 (서버 배포 절차는 [deploy/README.md](deploy/README.md))
- `develop`: 기본 · 통합 브랜치
- 기능 작업은 `develop`에서 `feat/*` `fix/*` 브랜치를 만들어 PR로 머지한다 (GitHub Flow).
