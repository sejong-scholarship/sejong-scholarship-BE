import { isStale } from './stale.js';

const NOW = new Date('2026-12-17T10:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

function run(over: Partial<Parameters<typeof isStale>[0]>) {
  return {
    status: 'queued' as const,
    requestedAt: NOW,
    startedAt: null,
    heartbeatAt: null,
    ...over,
  };
}

describe('isStale', () => {
  it('queued 10분 이내는 false', () => {
    expect(isStale(run({ requestedAt: minutesAgo(10) }), NOW)).toBe(false);
  });

  it('queued 10분 넘게 지나면 true', () => {
    expect(isStale(run({ requestedAt: minutesAgo(10.01) }), NOW)).toBe(true);
  });

  it('running heartbeat 2분 이내는 false', () => {
    const r = run({
      status: 'running',
      requestedAt: minutesAgo(60),
      heartbeatAt: minutesAgo(2),
    });
    expect(isStale(r, NOW)).toBe(false);
  });

  it('running heartbeat 2분 넘게 없으면 true', () => {
    const r = run({
      status: 'running',
      requestedAt: minutesAgo(60),
      heartbeatAt: minutesAgo(2.5),
    });
    expect(isStale(r, NOW)).toBe(true);
  });

  it('running인데 heartbeat가 아직 없으면 시작 시각 기준', () => {
    const base = { status: 'running' as const, requestedAt: minutesAgo(60) };
    expect(isStale(run({ ...base, startedAt: minutesAgo(1) }), NOW)).toBe(
      false,
    );
    expect(isStale(run({ ...base, startedAt: minutesAgo(3) }), NOW)).toBe(true);
  });

  it.each(['succeeded', 'failed', 'cancelled'] as const)(
    '%s는 항상 false',
    (status) => {
      expect(isStale(run({ status, requestedAt: minutesAgo(999) }), NOW)).toBe(
        false,
      );
    },
  );
});
