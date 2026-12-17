import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/setup-app.js';

// ADMIN_TOKEN은 vitest.config.e2e.ts의 test.env에서 넣는다.
const TOKEN = process.env.ADMIN_TOKEN as string;
const SEED_SCHEDULE = {
  enabled: false,
  times: ['07:00', '19:00'],
  options: { maxPages: 1, onlyNew: true },
  lastEnqueuedAt: null,
};

describe('Admin collection (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const api = () => request(app.getHttpServer());
  const get = (url: string) => api().get(url).set('x-admin-token', TOKEN);
  const post = (url: string, body?: object) =>
    api().post(url).set('x-admin-token', TOKEN).send(body);
  const put = (url: string, body: object) =>
    api().put(url).set('x-admin-token', TOKEN).send(body);

  beforeAll(async () => {
    // 이 테스트는 수집 테이블을 비운다 — 테스트 DB에서만 돈다.
    expect(process.env.DATABASE_URL).toMatch(/sejong_scholarship_test|_test\b/);
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.collectionRun.deleteMany();
    await prisma.collectionSchedule.upsert({
      where: { source: 'sejong_board' },
      create: { source: 'sejong_board', ...SEED_SCHEDULE },
      update: SEED_SCHEDULE,
    });
  });

  afterAll(async () => {
    await prisma.collectionRun.deleteMany();
    await app.close();
  });

  describe('인증', () => {
    it('토큰 맞으면 GET /admin/session 204', async () => {
      await get('/admin/session').expect(204);
    });

    it.each([
      ['GET', '/admin/session'],
      ['GET', '/admin/collection-runs'],
      ['POST', '/admin/collection-runs'],
      ['GET', '/admin/collection-schedules'],
      ['PUT', '/admin/collection-schedules/sejong_board'],
    ])('토큰 없으면 %s %s 404 (없는 경로와 같은 모양)', async (method, url) => {
      const res = await api()[method.toLowerCase() as 'get'](url).expect(404);
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: `Cannot ${method} ${url}`,
      });
    });

    it('토큰 틀리면 404', async () => {
      await api()
        .get('/admin/session')
        .set('x-admin-token', `${TOKEN}x`)
        .expect(404);
      await api()
        .get('/admin/session')
        .set('x-admin-token', 'wrong')
        .expect(404);
    });

    it('토큰 없이 잘못된 본문을 보내도 400이 아니라 404', async () => {
      await api().post('/admin/collection-runs').send({ nope: 1 }).expect(404);
    });

    it('없는 경로 기본 404도 공통 에러 형식', async () => {
      const res = await api().get('/nope').expect(404);
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Cannot GET /nope',
      });
    });
  });

  describe('POST /admin/collection-runs', () => {
    it('201, manual·queued로 생성', async () => {
      const res = await post('/admin/collection-runs', {
        source: 'sejong_board',
        requestedBy: '이규형',
        options: {
          maxPages: 3,
          since: '2026-12-01',
          onlyNew: true,
          attachments: false,
        },
      }).expect(201);
      expect(res.body).toMatchObject({
        source: 'sejong_board',
        trigger: 'manual',
        status: 'queued',
        requestedBy: '이규형',
        options: {
          maxPages: 3,
          since: '2026-12-01',
          onlyNew: true,
          attachments: false,
        },
        cancelRequested: false,
        startedAt: null,
        finishedAt: null,
        heartbeatAt: null,
        workerId: null,
        progress: null,
        result: null,
        error: null,
        stale: false,
      });
      expect(res.body.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(new Date(res.body.requestedAt).toISOString()).toBe(
        res.body.requestedAt,
      );
    });

    it('options 없으면 {}', async () => {
      const res = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(201);
      expect(res.body.options).toEqual({});
      expect(res.body.requestedBy).toBeNull();
    });

    it('같은 source에 queued가 있으면 409 RUN_IN_PROGRESS + 기존 실행', async () => {
      const first = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(201);
      const res = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(409);
      expect(res.body).toMatchObject({
        statusCode: 409,
        code: 'RUN_IN_PROGRESS',
      });
      expect(typeof res.body.message).toBe('string');
      expect(res.body.run).toMatchObject({
        id: first.body.id,
        status: 'queued',
      });
    });

    it('running이 있어도 409', async () => {
      const running = await prisma.collectionRun.create({
        data: {
          source: 'sejong_board',
          trigger: 'schedule',
          status: 'running',
          startedAt: new Date(),
        },
      });
      const res = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(409);
      expect(res.body.run.id).toBe(running.id);
    });

    it('끝난 실행만 있으면 새로 생성', async () => {
      await prisma.collectionRun.create({
        data: {
          source: 'sejong_board',
          trigger: 'manual',
          status: 'succeeded',
        },
      });
      await post('/admin/collection-runs', { source: 'sejong_board' }).expect(
        201,
      );
    });

    it('동시에 여러 요청이 와도 하나만 생성', async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          post('/admin/collection-runs', { source: 'sejong_board' }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(7);
      expect(await prisma.collectionRun.count()).toBe(1);
    });

    it.each([
      [{ source: 'sejong_board', nope: 1 }],
      [{ source: 'sejong_board', options: { maxPages: 1, extra: true } }],
      [{ source: 'other' }],
      [{}],
      [{ source: 'sejong_board', options: { since: '2026-1-1' } }],
    ])('잘못된 본문 %o → 400 VALIDATION_FAILED', async (body) => {
      const res = await post('/admin/collection-runs', body).expect(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
      });
      expect(typeof res.body.message).toBe('string');
    });
  });

  describe('GET /admin/collection-runs', () => {
    async function seed(n: number) {
      for (let i = 0; i < n; i++) {
        await prisma.collectionRun.create({
          data: {
            source: 'sejong_board',
            trigger: 'manual',
            status: 'succeeded',
            requestedAt: new Date(Date.UTC(2026, 11, 1, 0, i)),
          },
        });
      }
    }

    it('최신순, 기본 20개', async () => {
      await seed(25);
      const res = await get('/admin/collection-runs').expect(200);
      expect(res.body).toHaveLength(20);
      const times = res.body.map((r: { requestedAt: string }) => r.requestedAt);
      expect(times).toEqual([...times].sort((a, b) => (a < b ? 1 : -1)));
      expect(times[0]).toBe('2026-12-01T00:24:00.000Z');
    });

    it('limit', async () => {
      await seed(5);
      const res = await get(
        '/admin/collection-runs?limit=2&source=sejong_board',
      ).expect(200);
      expect(res.body).toHaveLength(2);
    });

    it('다른 source는 빠진다', async () => {
      await seed(2);
      await prisma.collectionRun.create({
        data: { source: 'other', trigger: 'manual' },
      });
      const res = await get(
        '/admin/collection-runs?source=sejong_board',
      ).expect(200);
      expect(res.body).toHaveLength(2);
    });

    it.each(['limit=0', 'limit=101', 'limit=x', 'source=other', 'foo=1'])(
      '%s → 400',
      async (q) => {
        const res = await get(`/admin/collection-runs?${q}`).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      },
    );

    it('오래 대기 중인 실행은 stale', async () => {
      await prisma.collectionRun.create({
        data: {
          source: 'sejong_board',
          trigger: 'manual',
          requestedAt: new Date(Date.now() - 11 * 60_000),
        },
      });
      const res = await get('/admin/collection-runs').expect(200);
      expect(res.body[0].stale).toBe(true);
    });
  });

  describe('GET /admin/collection-runs/:id', () => {
    it('200', async () => {
      const created = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(201);
      const res = await get(`/admin/collection-runs/${created.body.id}`).expect(
        200,
      );
      expect(res.body).toEqual(created.body);
    });

    it.each(['00000000-0000-4000-8000-000000000000', 'not-a-uuid'])(
      '없는 id %s → 404',
      async (id) => {
        const res = await get(`/admin/collection-runs/${id}`).expect(404);
        expect(res.body.code).toBe('NOT_FOUND');
      },
    );
  });

  describe('POST /admin/collection-runs/:id/cancel', () => {
    it('queued → cancelled, finishedAt 기록', async () => {
      const created = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(201);
      const res = await post(
        `/admin/collection-runs/${created.body.id}/cancel`,
      ).expect(200);
      expect(res.body).toMatchObject({
        id: created.body.id,
        status: 'cancelled',
      });
      expect(res.body.finishedAt).not.toBeNull();
      // 취소 후 새 요청 가능
      await post('/admin/collection-runs', { source: 'sejong_board' }).expect(
        201,
      );
    });

    it('running → cancelRequested만 true', async () => {
      const run = await prisma.collectionRun.create({
        data: {
          source: 'sejong_board',
          trigger: 'manual',
          status: 'running',
          startedAt: new Date(),
        },
      });
      const res = await post(`/admin/collection-runs/${run.id}/cancel`).expect(
        200,
      );
      expect(res.body).toMatchObject({
        status: 'running',
        cancelRequested: true,
        finishedAt: null,
      });
    });

    it.each(['succeeded', 'failed', 'cancelled'] as const)(
      '%s → 409 RUN_FINISHED',
      async (status) => {
        const run = await prisma.collectionRun.create({
          data: {
            source: 'sejong_board',
            trigger: 'manual',
            status,
            finishedAt: new Date(),
          },
        });
        const res = await post(
          `/admin/collection-runs/${run.id}/cancel`,
        ).expect(409);
        expect(res.body).toMatchObject({
          statusCode: 409,
          code: 'RUN_FINISHED',
        });
      },
    );

    it('없는 id → 404', async () => {
      await post(
        '/admin/collection-runs/00000000-0000-4000-8000-000000000000/cancel',
      ).expect(404);
    });

    it('빈 본문 허용', async () => {
      const created = await post('/admin/collection-runs', {
        source: 'sejong_board',
      }).expect(201);
      await post(`/admin/collection-runs/${created.body.id}/cancel`, {}).expect(
        200,
      );
    });
  });

  describe('자동 실행 설정', () => {
    it('GET 목록에 시드 kosaf_api · sejong_board', async () => {
      const res = await get('/admin/collection-schedules').expect(200);
      expect(res.body).toEqual([
        {
          source: 'kosaf_api',
          enabled: false,
          times: ['06:00'],
          options: {},
          lastEnqueuedAt: null,
          updatedAt: expect.any(String),
        },
        {
          source: 'sejong_board',
          enabled: false,
          times: ['07:00', '19:00'],
          options: { maxPages: 1, onlyNew: true },
          lastEnqueuedAt: null,
          updatedAt: expect.any(String),
        },
      ]);
    });

    it('PUT 200, 값 반영', async () => {
      const res = await put('/admin/collection-schedules/sejong_board', {
        enabled: true,
        times: ['06:30', '18:00', '22:15'],
        options: { maxPages: 2, onlyNew: false },
      }).expect(200);
      expect(res.body).toMatchObject({
        source: 'sejong_board',
        enabled: true,
        times: ['06:30', '18:00', '22:15'],
        options: { maxPages: 2, onlyNew: false },
      });
      const list = await get('/admin/collection-schedules').expect(200);
      expect(list.body[0].enabled).toBe(true);
    });

    it('PUT options 생략하면 기존 options 유지', async () => {
      const res = await put('/admin/collection-schedules/sejong_board', {
        enabled: true,
        times: ['08:00'],
      }).expect(200);
      expect(res.body.options).toEqual({ maxPages: 1, onlyNew: true });
    });

    it.each([
      [{ enabled: true, times: ['25:00'] }],
      [{ enabled: true, times: [] }],
      [{ enabled: true, times: ['07:00', '07:00'] }],
      [
        {
          enabled: true,
          times: ['1:00', '2:00', '3:00', '4:00', '5:00', '6:00', '7:00'],
        },
      ],
      [{ enabled: 'yes', times: ['07:00'] }],
      [{ enabled: true, times: ['07:00'], extra: 1 }],
      [{ enabled: true, times: ['07:00'], options: { maxPages: 0 } }],
    ])('PUT 잘못된 본문 %o → 400', async (body) => {
      const res = await put(
        '/admin/collection-schedules/sejong_board',
        body,
      ).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('없는 source → 404', async () => {
      const res = await put('/admin/collection-schedules/nope', {
        enabled: true,
        times: ['07:00'],
      }).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });
});
