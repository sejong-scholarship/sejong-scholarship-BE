import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  type TestContext,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

const record = (name: string) => ({
  schema_version: '1',
  notice_type: 'application',
  name,
  organization: '학생지원팀',
  category: 'internal',
  apply_route: 'school',
  schedule: [
    {
      step: '접수',
      end: '2099-01-10T16:00:00+09:00',
      is_deadline: true,
      evidence: { quote: '접수' },
    },
    {
      step: '발표',
      end: '2099-01-20',
      is_deadline: false,
      evidence: { quote: '발표' },
    },
    { step: '상시', is_deadline: false, evidence: { quote: '상시' } },
  ],
  tracks: [
    { amount: { kind: 'fixed_krw', value: 1_000_000 }, duplicate_rules: [] },
  ],
  conditions: [],
});

describe('CAL-1 POST /me/calendar.ics (e2e)', () => {
  let ctx: TestContext;
  let n = 0;
  const clean = async () => {
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
  };
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await cleanUsers(ctx);
    await clean();
  });
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await clean();
    await ctx.app.close();
  });

  async function seed(
    name: string,
    status: 'published' | 'hidden' = 'published',
  ) {
    n += 1;
    const notice = await ctx.prisma.notice.create({
      data: {
        source: 'manual',
        sourceId: `cal-${n}`,
        url: `https://example.com/${n}`,
        title: `원문 ${name}`,
        noticeType: 'application',
        bodyText: '본문',
        attachments: [],
        contentHash: 'h',
        status,
        fetchedAt: new Date(),
      },
    });
    const rec = await ctx.prisma.scholarshipRecord.create({
      data: {
        noticeId: notice.id,
        version: 1,
        record: record(name) as Prisma.InputJsonObject,
        structuredBy: 'admin',
      },
    });
    await ctx.prisma.notice.update({
      where: { id: notice.id },
      data: { currentRecordId: rec.id },
    });
    return notice;
  }
  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const count = (s: string, needle: string) => s.split(needle).length - 1;
  // supertest 가 text/calendar 를 문자열로 받도록
  const post = (token: string, body: unknown) =>
    ctx
      .api()
      .post('/me/calendar.ics')
      .set(bearer(token))
      .buffer(true)
      .parse((res, cb) => {
        let d = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (d += c));
        res.on('end', () => cb(null, d));
      })
      .send(body as object);

  it('200 · 헤더 · 단계별 VEVENT (end 없는 단계 제외) · 마감 알림 2개', async () => {
    const { accessToken } = await registerAndLogin(ctx, 'cal1@example.com');
    const a = await seed('장학금 가');
    const b = await seed('장학금 나');
    const res = await post(accessToken, {
      scholarshipIds: [a.id, b.id],
    }).expect(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="sejong-scholarships.ics"',
    );
    expect(res.headers['x-skipped-count']).toBe('0');
    const ics = res.body as string;
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(count(ics, 'BEGIN:VEVENT')).toBe(4);
    expect(count(ics, 'BEGIN:VALARM')).toBe(4);
    expect(ics).toContain(`UID:${a.id}-deadline@sejong-scholarship`);
    expect(ics).toContain('SEQUENCE:1');
    expect(ics).toContain('SUMMARY:[마감] 장학금 가');
    expect(ics).toContain(`URL:https://example.com/`);
  });

  it('게시되지 않았거나 없는 id 는 건너뛰고 X-Skipped-Count, 중복 id 는 하나로', async () => {
    const { accessToken } = await registerAndLogin(ctx, 'cal2@example.com');
    const a = await seed('장학금 가');
    const hidden = await seed('숨김', 'hidden');
    const res = await post(accessToken, {
      scholarshipIds: [a.id, a.id, hidden.id, randomUUID()],
    }).expect(200);
    expect(res.headers['x-skipped-count']).toBe('2');
    const ics = res.body as string;
    expect(count(ics, 'BEGIN:VEVENT')).toBe(2);
    expect(ics).not.toContain('숨김');
  });

  it('전부 건너뛰어도 200 빈 캘린더', async () => {
    const { accessToken } = await registerAndLogin(ctx, 'cal3@example.com');
    const res = await post(accessToken, {
      scholarshipIds: [randomUUID()],
    }).expect(200);
    expect(res.headers['x-skipped-count']).toBe('1');
    expect(count(res.body as string, 'BEGIN:VEVENT')).toBe(0);
  });

  it('토큰이 없으면 401', async () => {
    await ctx
      .api()
      .post('/me/calendar.ics')
      .send({ scholarshipIds: [randomUUID()] })
      .expect(401);
  });

  it('재학생 인증 전이면 403 STUDENT_NOT_VERIFIED', async () => {
    const { accessToken } = await registerAndLogin(
      ctx,
      'cal4@example.com',
      undefined,
      false,
    );
    const res = await ctx
      .api()
      .post('/me/calendar.ics')
      .set(bearer(accessToken))
      .send({ scholarshipIds: [randomUUID()] })
      .expect(403);
    expect(res.body.code).toBe('STUDENT_NOT_VERIFIED');
  });

  it.each([
    ['본문 없음', undefined],
    ['빈 배열', { scholarshipIds: [] }],
    ['uuid 아님', { scholarshipIds: ['abc'] }],
    ['배열 아님', { scholarshipIds: 'x' }],
    [
      '201개',
      { scholarshipIds: Array.from({ length: 201 }, () => randomUUID()) },
    ],
    ['모르는 필드', { scholarshipIds: [randomUUID()], extra: 1 }],
  ])('잘못된 입력은 400 (%s)', async (_name, body) => {
    const { accessToken } = await registerAndLogin(
      ctx,
      `cal5-${n++}@example.com`,
    );
    await ctx
      .api()
      .post('/me/calendar.ics')
      .set(bearer(accessToken))
      .send(body)
      .expect(400);
  });

  it('200개는 통과', async () => {
    const { accessToken } = await registerAndLogin(ctx, 'cal6@example.com');
    const res = await post(accessToken, {
      scholarshipIds: Array.from({ length: 200 }, () => randomUUID()),
    }).expect(200);
    expect(res.headers['x-skipped-count']).toBe('200');
  });
});
