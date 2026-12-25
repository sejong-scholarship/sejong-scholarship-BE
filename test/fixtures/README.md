# 판정 테스트 입력

pipeline 레포의 판정 케이스 사본이다. **직접 고치지 않는다** (원본이 바뀌면 다시 복사).

- 출처: `sejong-scholarship-pipeline` (develop, 커밋 `c0ea19cfbee341316cc192dedc3cbe2bd2b81b8e`)
- 복사 시점: 2026-12-17
- 복사 대상
  - `fixtures/judgment/*.json` (20개) → `test/fixtures/judgment/`
  - `examples/records/*.json` (케이스가 참조하는 3개) → `test/fixtures/examples/records/` (케이스의 `records` 경로가 `examples/records/...`라 이 디렉터리 기준으로 읽는다)
  - `data/departments.json` → `data/departments.json` (런타임에서도 읽는다)
  - `schema/profile.v1.schema.json` → `schemas/profile.v1.schema.json`
- 원본과 같은지 확인 (줄바꿈 차이는 무시): `npm run fixtures:check -- <pipeline 레포 경로>`

테스트는 `src/matching/judgment-cases.spec.ts`. `expected.result`·`conditions[].state`·`duplicate`·`expected_amount_krw`·`by_track[]`을 모두 검증한다 (`duplicate: affects_existing`은 `duplicate.result=ok` + `affectsExisting` 비어 있지 않음).
