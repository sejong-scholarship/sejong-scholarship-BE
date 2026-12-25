// 수집 출처 키. 세종대 게시판 · 한국장학재단 API (tables.md collection_runs.source).
export const COLLECTION_SOURCES = ['sejong_board', 'kosaf_api'] as const;
export type CollectionSource = (typeof COLLECTION_SOURCES)[number];
