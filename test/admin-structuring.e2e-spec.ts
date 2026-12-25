import type { Prisma } from '@prisma/client';
import {
  createTestApp,
  adminLogin,
  ADMIN_USERNAME,
  type TestContext,
} from './helpers.js';

const UUID0 = '00000000-0000-4000-8000-000000000000';
const MIN = 60_000;

const ESTIMATE_OK = {
  targets: 238,
  excluded: 0,
  mode: 'sync',
  model: 'claude-haiku-5-5',
  inputTokens: 3160945,
  outputTokens: 833000,
  estCostUsd: 0.2683,
  worstCostUsd: 0.634,
  limitUsd: 2.0,
  allowed: true,
  mock: false,
};

describe('Admin structuring (e2e)', () => {
  let ctx: TestContext;
  let AUTH = '';
  const get = (url: string) => ctx.api().get(url).set('Authorization', AUTH);
  const post = (url: string, body?: object) =>
    ctx.api().post(url).set('Authorization', AUTH).send(body);

  const clean = async () => {
    await ctx.prisma.runLog.deleteMany();
    await ctx.prisma.structuringRun.deleteMany();
    await ctx.prisma.collectionRun.deleteMany();
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
  };

  // 워커가 하는 일을 흉내 낸다 (테스트 DB에 직접 행을 넣는다)
  const seedRun = (data: Prisma.StructuringRunCreateInput = {}) =>
    ctx.prisma.structuringRun.create({ data });
  const awaiting = (
    over: Prisma.StructuringRunCreateInput = {},
    estimate: object = ESTIMATE_OK,
  ) =>
    seedRun({
      status: 'awaiting_approval',
      estimate,
      estimatedAt: new Date(),
      options: { limit: 50, batch: false, retryFailed: false },
      ...over,
    });

  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toMatch(/_test\b/);
    ctx = await createTestApp();
    AUTH = await adminLogin(ctx.api);
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await ctx.app.close();
  });

  describe('인증', () => {
    it.each([
      ['GET', '/admin/structuring-runs'],
      ['POST', '/admin/structuring-runs'],
      ['GET', `/admin/structuring-runs/${UUID0}`],
      ['POST', `/admin/structuring-runs/${UUID0}/approve`],
      ['POST', `/admin/structuring-runs/${UUID0}/cancel`],
      ['GET', `/admin/structuring-runs/${UUID0}/logs`],
      ['GET', '/admin/structuring-summary'],
      ['GET', `/admin/collection-runs/${UUID0}/logs`],
    ])('헤더 없으면 %s %s 404', async (method, url) => {
      await ctx.api()[method.toLowerCase() as 'get'](url).expect(404);
    });

    it('틀린 토큰은 401', async () => {
      await ctx
        .api()
        .get('/admin/structuring-runs')
        .set('Authorization', 'Bearer x')
        .expect(401);
      await ctx
        .api()
        .get('/admin/structuring-summary')
        .set('Authorization', 'Bearer x')
        .expect(401);
    });
  });

  describe('POST /admin/structuring-runs (ADM-S1)', () => {
    it('201, 기본값을 채워 estimating으로 생성', async () => {
      const res = await post('/admin/structuring-runs', {}).expect(201);
      expect(res.body).toMatchObject({
        trigger: 'manual',
        requestedBy: ADMIN_USERNAME,
        status: 'estimating',
        options: { limit: 50, batch: false, retryFailed: false },
        estimate: null,
        estimatedAt: null,
        approveExpiresAt: null,
        cancelRequested: false,
        startedAt: null,
        finishedAt: null,
        progress: null,
        result: null,
        error: null,
      });
      expect(res.body.options).not.toHaveProperty('source');
      expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('받은 옵션을 저장', async () => {
      const res = await post('/admin/structuring-runs', {
        source: 'sejong_board',
        limit: 2000,
        batch: true,
        retryFailed: true,
      }).expect(201);
      expect(res.body.options).toEqual({
        source: 'sejong_board',
        limit: 2000,
        batch: true,
        retryFailed: true,
      });
    });

    it.each([
      [{ limit: 0 }],
      [{ limit: 2001 }],
      [{ limit: 1.5 }],
      [{ limit: '50' }],
      [{ source: 'other' }],
      [{ batch: 'yes' }],
      [{ retryFailed: 1 }],
      [{ requestedBy: 'x' }],
      [{ unknown: 1 }],
    ])('잘못된 본문 %j → 400', async (body) => {
      const res = await post('/admin/structuring-runs', body).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await ctx.prisma.structuringRun.count()).toBe(0);
    });

    it.each(['estimating', 'awaiting_approval', 'queued', 'running'] as const)(
      '%s 실행이 있으면 409 STRUCTURING_RUN_ACTIVE',
      async (status) => {
        const run = await seedRun({ status });
        const res = await post('/admin/structuring-runs', {}).expect(409);
        expect(res.body).toMatchObject({
          statusCode: 409,
          code: 'STRUCTURING_RUN_ACTIVE',
          run: { id: run.id },
        });
      },
    );

    it.each(['succeeded', 'failed', 'cancelled'] as const)(
      '%s 실행만 있으면 새로 만들 수 있다',
      async (status) => {
        await seedRun({ status });
        await post('/admin/structuring-runs', {}).expect(201);
      },
    );

    it('동시에 요청하면 하나만 201, 나머지는 409 (부분 고유 인덱스)', async () => {
      const results = await Promise.all(
        Array.from({ length: 6 }, () => post('/admin/structuring-runs', {})),
      );
      const codes = results.map((r) => r.status).sort((a, b) => a - b);
      expect(codes).toEqual([201, 409, 409, 409, 409, 409]);
      for (const r of results.filter((x) => x.status === 409)) {
        expect(r.body.code).toBe('STRUCTURING_RUN_ACTIVE');
      }
      expect(await ctx.prisma.structuringRun.count()).toBe(1);
    });
  });

  describe('GET /admin/structuring-runs (ADM-S2, S3)', () => {
    it('items 최신순, limit 적용', async () => {
      const base = Date.now();
      const old = await seedRun({
        status: 'succeeded',
        requestedAt: new Date(base - 3 * MIN),
      });
      const mid = await seedRun({
        status: 'failed',
        requestedAt: new Date(base - 2 * MIN),
      });
      const recent = await seedRun({
        status: 'cancelled',
        requestedAt: new Date(base - MIN),
      });
      const res = await get('/admin/structuring-runs').expect(200);
      expect(res.body.items.map((r: { id: string }) => r.id)).toEqual([
        recent.id,
        mid.id,
        old.id,
      ]);
      const two = await get('/admin/structuring-runs?limit=2').expect(200);
      expect(two.body.items).toHaveLength(2);
    });

    it.each(['0', '101', 'x', '1.5'])('limit=%s → 400', async (limit) => {
      await get(`/admin/structuring-runs?limit=${limit}`).expect(400);
    });

    it('GET :id — 필드와 approveExpiresAt(estimatedAt+60분)', async () => {
      const estimatedAt = new Date('2026-12-20T01:00:00.000Z');
      const run = await awaiting({ estimatedAt });
      const res = await get(`/admin/structuring-runs/${run.id}`).expect(200);
      expect(res.body).toMatchObject({
        id: run.id,
        status: 'awaiting_approval',
        estimate: ESTIMATE_OK,
        estimatedAt: '2026-12-20T01:00:00.000Z',
        approveExpiresAt: '2026-12-20T02:00:00.000Z',
      });
      expect(Object.keys(res.body).sort()).toEqual(
        [
          'id',
          'trigger',
          'requestedBy',
          'status',
          'options',
          'estimate',
          'estimatedAt',
          'approvedBy',
          'approvedAt',
          'cancelRequested',
          'requestedAt',
          'startedAt',
          'finishedAt',
          'heartbeatAt',
          'workerId',
          'progress',
          'result',
          'error',
          'approveExpiresAt',
        ].sort(),
      );
    });

    it('없거나 uuid가 아니면 404', async () => {
      await get(`/admin/structuring-runs/${UUID0}`).expect(404);
      await get('/admin/structuring-runs/nope').expect(404);
    });
  });

  describe('POST :id/approve (ADM-S4)', () => {
    it('200, queued로 바뀌고 승인자·시각 기록', async () => {
      const run = await awaiting();
      const res = await post(
        `/admin/structuring-runs/${run.id}/approve`,
      ).expect(200);
      expect(res.body).toMatchObject({
        id: run.id,
        status: 'queued',
        approvedBy: ADMIN_USERNAME,
      });
      expect(res.body.approvedAt).toEqual(expect.any(String));
      const row = await ctx.prisma.structuringRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(row.status).toBe('queued');
    });

    it.each([
      'estimating',
      'queued',
      'running',
      'succeeded',
      'failed',
      'cancelled',
    ] as const)('%s → 409 INVALID_STATUS', async (status) => {
      const run = await seedRun({ status });
      const res = await post(
        `/admin/structuring-runs/${run.id}/approve`,
      ).expect(409);
      expect(res.body.code).toBe('INVALID_STATUS');
      const row = await ctx.prisma.structuringRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(row.status).toBe(status);
    });

    it('allowed=false → 409 ESTIMATE_NOT_ALLOWED', async () => {
      const run = await awaiting(
        {},
        { ...ESTIMATE_OK, allowed: false, worstCostUsd: 9 },
      );
      const res = await post(
        `/admin/structuring-runs/${run.id}/approve`,
      ).expect(409);
      expect(res.body.code).toBe('ESTIMATE_NOT_ALLOWED');
      expect(
        (
          await ctx.prisma.structuringRun.findUniqueOrThrow({
            where: { id: run.id },
          })
        ).status,
      ).toBe('awaiting_approval');
    });

    it('estimate가 없어도 ESTIMATE_NOT_ALLOWED', async () => {
      const run = await seedRun({
        status: 'awaiting_approval',
        estimatedAt: new Date(),
      });
      const res = await post(
        `/admin/structuring-runs/${run.id}/approve`,
      ).expect(409);
      expect(res.body.code).toBe('ESTIMATE_NOT_ALLOWED');
    });

    it('estimatedAt 61분 전 → 409 ESTIMATE_STALE, 59분 전 → 200', async () => {
      const stale = await awaiting({
        estimatedAt: new Date(Date.now() - 61 * MIN),
      });
      const res = await post(
        `/admin/structuring-runs/${stale.id}/approve`,
      ).expect(409);
      expect(res.body.code).toBe('ESTIMATE_STALE');
      await ctx.prisma.structuringRun.update({
        where: { id: stale.id },
        data: { status: 'cancelled' },
      });
      const fresh = await awaiting({
        estimatedAt: new Date(Date.now() - 59 * MIN),
      });
      await post(`/admin/structuring-runs/${fresh.id}/approve`).expect(200);
    });

    it('allowed=false가 stale보다 먼저 판단된다', async () => {
      const run = await awaiting(
        { estimatedAt: new Date(Date.now() - 120 * MIN) },
        { ...ESTIMATE_OK, allowed: false },
      );
      const res = await post(
        `/admin/structuring-runs/${run.id}/approve`,
      ).expect(409);
      expect(res.body.code).toBe('ESTIMATE_NOT_ALLOWED');
    });

    it('두 번 승인하면 두 번째는 409 INVALID_STATUS', async () => {
      const run = await awaiting();
      await post(`/admin/structuring-runs/${run.id}/approve`).expect(200);
      const res = await post(
        `/admin/structuring-runs/${run.id}/approve`,
      ).expect(409);
      expect(res.body.code).toBe('INVALID_STATUS');
    });

    it('없는 실행 404', async () => {
      await post(`/admin/structuring-runs/${UUID0}/approve`).expect(404);
    });
  });

  describe('POST :id/cancel (ADM-S5)', () => {
    it.each(['estimating', 'awaiting_approval', 'queued'] as const)(
      '%s → 바로 cancelled + finishedAt',
      async (status) => {
        const run = await seedRun({ status });
        const res = await post(
          `/admin/structuring-runs/${run.id}/cancel`,
        ).expect(200);
        expect(res.body).toMatchObject({
          status: 'cancelled',
          cancelRequested: false,
        });
        expect(res.body.finishedAt).toEqual(expect.any(String));
        // 취소하면 새 실행을 만들 수 있다
        await post('/admin/structuring-runs', {}).expect(201);
      },
    );

    it('running → cancelRequested=true, 상태는 그대로 (두 번 해도 200)', async () => {
      const run = await seedRun({ status: 'running', startedAt: new Date() });
      const res = await post(`/admin/structuring-runs/${run.id}/cancel`).expect(
        200,
      );
      expect(res.body).toMatchObject({
        status: 'running',
        cancelRequested: true,
        finishedAt: null,
      });
      const again = await post(
        `/admin/structuring-runs/${run.id}/cancel`,
      ).expect(200);
      expect(again.body).toMatchObject({
        status: 'running',
        cancelRequested: true,
      });
    });

    it.each(['succeeded', 'failed', 'cancelled'] as const)(
      '%s → 409 INVALID_STATUS',
      async (status) => {
        const run = await seedRun({ status });
        const res = await post(
          `/admin/structuring-runs/${run.id}/cancel`,
        ).expect(409);
        expect(res.body.code).toBe('INVALID_STATUS');
      },
    );

    it('없는 실행 404', async () => {
      await post(`/admin/structuring-runs/${UUID0}/cancel`).expect(404);
    });
  });

  describe('로그 (ADM-L1, ADM-S6)', () => {
    const seedLogs = (
      kind: 'collection' | 'structuring',
      runId: string,
      n: number,
    ) =>
      ctx.prisma.runLog.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          runKind: kind,
          runId,
          seq: i + 1,
          level: i % 3 === 0 ? 'warn' : 'info',
          message: `line ${i + 1}`,
        })),
      });

    it('구조화: seq 오름차순, 필드, after/limit/nextAfter', async () => {
      const run = await seedRun({ status: 'running' });
      await seedLogs('structuring', run.id, 5);
      const all = await get(`/admin/structuring-runs/${run.id}/logs`).expect(
        200,
      );
      expect(all.body.items.map((i: { seq: number }) => i.seq)).toEqual([
        1, 2, 3, 4, 5,
      ]);
      expect(all.body.items[0]).toEqual({
        seq: 1,
        at: expect.any(String),
        level: 'warn',
        message: 'line 1',
      });
      expect(all.body).toMatchObject({ nextAfter: 5, done: false });

      const page = await get(
        `/admin/structuring-runs/${run.id}/logs?after=1&limit=2`,
      ).expect(200);
      expect(page.body.items.map((i: { seq: number }) => i.seq)).toEqual([
        2, 3,
      ]);
      expect(page.body).toMatchObject({ nextAfter: 3, done: false });

      const empty = await get(
        `/admin/structuring-runs/${run.id}/logs?after=5`,
      ).expect(200);
      expect(empty.body).toEqual({ items: [], nextAfter: 5, done: false });
    });

    it('줄이 없고 after도 없으면 nextAfter null', async () => {
      const run = await seedRun({ status: 'estimating' });
      const res = await get(`/admin/structuring-runs/${run.id}/logs`).expect(
        200,
      );
      expect(res.body).toEqual({ items: [], nextAfter: null, done: false });
    });

    it.each(['succeeded', 'failed', 'cancelled'] as const)(
      '%s: 더 줄 게 남으면 done=false, 다 주면 true',
      async (status) => {
        const run = await seedRun({ status });
        await seedLogs('structuring', run.id, 3);
        const first = await get(
          `/admin/structuring-runs/${run.id}/logs?limit=2`,
        ).expect(200);
        expect(first.body).toMatchObject({ nextAfter: 2, done: false });
        const rest = await get(
          `/admin/structuring-runs/${run.id}/logs?after=2&limit=2`,
        ).expect(200);
        expect(rest.body.items).toHaveLength(1);
        expect(rest.body).toMatchObject({ nextAfter: 3, done: true });
        const exact = await get(
          `/admin/structuring-runs/${run.id}/logs?limit=3`,
        ).expect(200);
        expect(exact.body).toMatchObject({ nextAfter: 3, done: true });
        const none = await get(
          `/admin/structuring-runs/${run.id}/logs?after=3`,
        ).expect(200);
        expect(none.body).toEqual({ items: [], nextAfter: 3, done: true });
      },
    );

    it('다른 실행·다른 종류의 로그는 섞이지 않는다', async () => {
      const a = await seedRun({ status: 'succeeded' });
      const b = await ctx.prisma.collectionRun.create({
        data: { source: 'sejong_board', trigger: 'manual', status: 'running' },
      });
      await seedLogs('structuring', a.id, 2);
      await seedLogs('collection', b.id, 4);
      // 같은 run_id를 다른 kind로 쓴 줄은 구조화 로그에 안 나온다
      await seedLogs('collection', a.id, 1);
      const sa = await get(`/admin/structuring-runs/${a.id}/logs`).expect(200);
      expect(sa.body.items).toHaveLength(2);
      const cb = await get(`/admin/collection-runs/${b.id}/logs`).expect(200);
      expect(cb.body.items).toHaveLength(4);
      const ca = await get(`/admin/collection-runs/${a.id}/logs`).expect(404);
      expect(ca.body.code).toBe('NOT_FOUND');
    });

    it('수집 로그: 끝난 실행은 done, 진행 중은 done=false', async () => {
      const done = await ctx.prisma.collectionRun.create({
        data: {
          source: 'sejong_board',
          trigger: 'manual',
          status: 'succeeded',
        },
      });
      const running = await ctx.prisma.collectionRun.create({
        data: { source: 'kosaf_api', trigger: 'manual', status: 'running' },
      });
      await seedLogs('collection', done.id, 2);
      await seedLogs('collection', running.id, 2);
      expect(
        (await get(`/admin/collection-runs/${done.id}/logs`).expect(200)).body,
      ).toMatchObject({
        nextAfter: 2,
        done: true,
      });
      expect(
        (await get(`/admin/collection-runs/${running.id}/logs`).expect(200))
          .body,
      ).toMatchObject({ nextAfter: 2, done: false });
    });

    it('5,000줄에서도 limit 1000으로 페이지를 이어 받는다', async () => {
      const run = await seedRun({ status: 'succeeded' });
      await seedLogs('structuring', run.id, 5000);
      let after: number | null = null;
      let total = 0;
      for (let i = 0; i < 10; i++) {
        const res: {
          body: { items: unknown[]; nextAfter: number; done: boolean };
        } = await get(
          `/admin/structuring-runs/${run.id}/logs?limit=1000${after === null ? '' : `&after=${after}`}`,
        ).expect(200);
        total += res.body.items.length;
        after = res.body.nextAfter;
        if (res.body.done) break;
      }
      expect(total).toBe(5000);
      expect(after).toBe(5000);
    });

    it.each([
      'after=-1',
      'after=x',
      'after=1.5',
      'limit=0',
      'limit=1001',
      'limit=x',
    ])('쿼리 %s → 400', async (q) => {
      const run = await seedRun({ status: 'running' });
      await get(`/admin/structuring-runs/${run.id}/logs?${q}`).expect(400);
      const col = await ctx.prisma.collectionRun.create({
        data: { source: 'sejong_board', trigger: 'manual' },
      });
      await get(`/admin/collection-runs/${col.id}/logs?${q}`).expect(400);
    });

    it('없는 실행·uuid 아님 → 404', async () => {
      await get(`/admin/structuring-runs/${UUID0}/logs`).expect(404);
      await get('/admin/structuring-runs/nope/logs').expect(404);
      await get(`/admin/collection-runs/${UUID0}/logs`).expect(404);
    });

    it('DB CHECK: run_kind·level 밖의 값은 들어가지 않는다', async () => {
      await expect(
        ctx.prisma.runLog.create({
          data: {
            runKind: 'x',
            runId: UUID0,
            seq: 1,
            level: 'info',
            message: 'm',
          },
        }),
      ).rejects.toThrow();
      await expect(
        ctx.prisma.runLog.create({
          data: {
            runKind: 'collection',
            runId: UUID0,
            seq: 1,
            level: 'debug',
            message: 'm',
          },
        }),
      ).rejects.toThrow();
    });
  });

  describe('GET /admin/structuring-summary (ADM-S7)', () => {
    const notice = (
      source: string,
      status: Prisma.NoticeCreateInput['status'],
      n = 1,
    ) =>
      ctx.prisma.notice.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          source,
          sourceId: `${source}-${status}-${i}`,
          title: 't',
          noticeType: 'application' as const,
          bodyText: 'b',
          contentHash: 'h',
          status,
          fetchedAt: new Date(),
        })),
      });

    it('비어 있으면 0', async () => {
      const res = await get('/admin/structuring-summary').expect(200);
      expect(res.body).toEqual({
        notices: {
          collected: 0,
          failed: 0,
          published: 0,
          hidden: 0,
          structured: 0,
        },
        bySource: {},
        totalCostUsd: 0,
      });
    });

    it('상태별·출처별 개수, mock 제외 비용 합', async () => {
      await notice('sejong_board', 'collected', 3);
      await notice('sejong_board', 'published', 2);
      await notice('sejong_board', 'failed', 1);
      await notice('kosaf_api', 'hidden', 4);
      await notice('kosaf_api', 'structured', 2);
      await notice('manual', 'published', 1);
      const base = Date.now();
      await seedRun({
        status: 'succeeded',
        requestedAt: new Date(base - 5 * MIN),
        result: { costUsd: 0.25, mock: false },
      });
      await seedRun({
        status: 'succeeded',
        requestedAt: new Date(base - 4 * MIN),
        result: { costUsd: 0.5, mock: false },
      });
      await seedRun({
        status: 'succeeded',
        requestedAt: new Date(base - 3 * MIN),
        result: { costUsd: 99, mock: true },
      });
      await seedRun({
        status: 'failed',
        requestedAt: new Date(base - 2 * MIN),
        error: 'x',
      });
      await seedRun({ status: 'running', result: { costUsd: 7 } });

      const res = await get('/admin/structuring-summary').expect(200);
      expect(res.body).toEqual({
        notices: {
          collected: 3,
          failed: 1,
          published: 3,
          hidden: 4,
          structured: 2,
        },
        bySource: {
          sejong_board: { collected: 3, failed: 1, published: 2, hidden: 0 },
          kosaf_api: { collected: 0, failed: 0, published: 0, hidden: 4 },
          manual: { collected: 0, failed: 0, published: 1, hidden: 0 },
        },
        totalCostUsd: 0.75,
      });
    });
  });
});
