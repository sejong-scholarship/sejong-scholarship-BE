## 무엇을

## 왜
<!-- 관련 PRD·API·ERD 문서 링크 (sejong-scholarship-docs/...) -->

## 어떻게 확인했나
- [ ] `npm test` / `npm run test:e2e`
- [ ] 직접 실행해 확인 (요청·응답 예시)

## 체크
- [ ] API가 바뀌었으면 `npm run openapi:export` 후 `openapi.json` 커밋, docs `tech/api/` 갱신
- [ ] DB가 바뀌었으면 마이그레이션 추가만, docs `tech/erd/changes/` 추가
- [ ] 보안: DTO 화이트리스트 · 사용자 ID는 토큰에서만 · 남의 리소스 404 · raw SQL 없음 · 비밀값 하드코딩/로그 없음
- [ ] 소득분위 · 특수자격을 서버로 받거나 저장하지 않음
