import { RunLogsService } from '../run-logs/run-logs.service.js';
import {
  StructuringRunsService,
  APPROVE_VALID_MS,
} from './structuring-runs.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

function makeRun(over: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    trigger: 'manual',
    requestedBy: 'a',
    status: 'awaiting_approval',
    options: { limit: 50, batch: false, retryFailed: false },
    estimate: { allowed: true },
    estimatedAt: new Date('2026-12-20T00:00:00Z'),
    approvedBy: null,
    approvedAt: null,
    cancelRequested: false,
    requestedAt: new Date('2026-12-20T00:00:00Z'),
    startedAt: null,
    finishedAt: null,
    heartbeatAt: null,
    workerId: null,
    progress: null,
    result: null,
    error: null,
    ...over,
  };
}

function setup(run: ReturnType<typeof makeRun>, now: Date) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    structuringRun: {
      findUnique: vi.fn().mockResolvedValue(run),
      updateMany,
    },
  } as unknown as PrismaService;
  const svc = new StructuringRunsService(prisma, {} as RunLogsService, {
    now: () => now,
  });
  return { svc, updateMany };
}

describe('StructuringRunsService.approve 만료 경계', () => {
  const est = new Date('2026-12-20T00:00:00Z');

  it('정확히 60분이면 아직 유효', async () => {
    const { svc, updateMany } = setup(
      makeRun(),
      new Date(est.getTime() + APPROVE_VALID_MS),
    );
    await svc.approve('11111111-1111-4111-8111-111111111111', 'admin');
    expect(updateMany).toHaveBeenCalled();
  });

  it('60분 1ms 지나면 estimate_stale', async () => {
    const { svc, updateMany } = setup(
      makeRun(),
      new Date(est.getTime() + APPROVE_VALID_MS + 1),
    );
    await expect(
      svc.approve('11111111-1111-4111-8111-111111111111', 'admin'),
    ).rejects.toMatchObject({
      code: 'estimate_stale',
    });
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('RunLogsService.read', () => {
  const rows = (n: number, from = 1) =>
    Array.from({ length: n }, (_, i) => ({
      seq: from + i,
      at: new Date(),
      level: 'info',
      message: 'm',
    }));

  function svcWith(found: ReturnType<typeof rows>) {
    const findMany = vi.fn().mockResolvedValue(found);
    return {
      svc: new RunLogsService({
        runLog: { findMany },
      } as unknown as PrismaService),
      findMany,
    };
  }

  it('limit+1줄을 읽어 더 있는지 판단, 잘라서 돌려준다', async () => {
    const { svc, findMany } = svcWith(rows(3));
    const res = await svc.read('structuring', 'r', { limit: 2 }, true);
    expect(findMany.mock.calls[0][0].take).toBe(3);
    expect(res.items.map((i) => i.seq)).toEqual([1, 2]);
    expect(res).toMatchObject({ nextAfter: 2, done: false });
  });

  it('after 조건은 seq > after', async () => {
    const { svc, findMany } = svcWith([]);
    const res = await svc.read(
      'collection',
      'r',
      { after: 7, limit: 500 },
      true,
    );
    expect(findMany.mock.calls[0][0].where).toEqual({
      runKind: 'collection',
      runId: 'r',
      seq: { gt: 7 },
    });
    expect(res).toEqual({ items: [], nextAfter: 7, done: true });
  });

  it('after 없고 줄 없으면 nextAfter null, 끝나지 않았으면 done=false', async () => {
    const { svc } = svcWith([]);
    expect(await svc.read('collection', 'r', { limit: 500 }, false)).toEqual({
      items: [],
      nextAfter: null,
      done: false,
    });
  });
});
