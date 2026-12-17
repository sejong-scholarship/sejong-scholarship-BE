import type { CollectionRunStatus } from '@prisma/client';

export const QUEUED_STALE_MS = 10 * 60_000;
export const RUNNING_STALE_MS = 2 * 60_000;

export interface StaleInput {
  status: CollectionRunStatus;
  requestedAt: Date;
  startedAt: Date | null;
  heartbeatAt: Date | null;
}

// admin-collection.md "응답의 실행": 워커가 꺼져 있거나 멈췄을 가능성.
// - queued인데 requestedAt이 10분 넘게 지남
// - running인데 heartbeatAt이 2분 넘게 없음 (아직 heartbeat 전이면 startedAt 기준)
export function isStale(run: StaleInput, now: Date): boolean {
  const ageFrom = (t: Date) => now.getTime() - t.getTime();
  if (run.status === 'queued')
    return ageFrom(run.requestedAt) > QUEUED_STALE_MS;
  if (run.status === 'running') {
    const last = run.heartbeatAt ?? run.startedAt ?? run.requestedAt;
    return ageFrom(last) > RUNNING_STALE_MS;
  }
  return false;
}
