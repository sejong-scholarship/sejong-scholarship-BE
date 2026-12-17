// 수집 출처 키. 현재 세종대 게시판만 (tables.md collection_runs.source).
export const COLLECTION_SOURCES = ['sejong_board'] as const;
export type CollectionSource = (typeof COLLECTION_SOURCES)[number];
