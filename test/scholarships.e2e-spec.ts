import type { Prisma } from '@prisma/client';
import { type TestContext, createTestApp } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const dateOnly = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

interface SeedOptions {
  name: string;
  category?: string;
  applyRoute?: string;
  endDate?: string | null; // is_deadline 단계 end
  tracks?: unknown[];
  status?: 'published' | 'hidden' | 'structured';
  withRecord?: boolean;
  postedDaysAgo?: number;
}

describe('Scholarships (e2e)', () => {
  let ctx: TestContext;
  let n = 0;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
    ctx.published.invalidate(); // 관리자 API를 거치지 않고 DB를 직접 바꾼다
  });
  afterAll(async () => {
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
    await ctx.app.close();
  });

  // 공고 + 구조화 레코드를 DB에 직접 넣는다 (구조화는 pipeline 몫이라 API가 없다)
  async function seed(o: SeedOptions) {
    n += 1;
    const record = {
      schema_version: '1',
      notice_type: 'application',
      name: o.name,
      organization: '학생지원팀',
      category: o.category ?? 'internal',
      apply_route: o.applyRoute ?? 'school',
      schedule: [
        { step: '발표', end: '2030-01-01', is_deadline: false },
        ...(o.endDate ? [{ step: '접수', end: o.endDate, is_deadline: true }] : []),
      ],
      tracks: o.tracks ?? [{ name: 't', amount: { kind: 'fixed_krw', value: 3_000_000 } }],
    };
    const notice = await ctx.prisma.notice.create({
      data: {
        source: 'manual',
        sourceId: `seed-${n}`,
        title: `원문 ${o.name}`,
        noticeType: 'application',
        bodyText: '본문',
        attachments: [{ name: 'a.pdf', kind: 'pdf', text: '비공개 추출 텍스트' }],
        contentHash: 'h',
        status: o.status ?? 'published',
        postedAt: new Date(Date.now() - (o.postedDaysAgo ?? n) * DAY),
        fetchedAt: new Date(),
        url: 'https://example.com/n',
      },
    });
    if (o.withRecord !== false) {
      const rec = await ctx.prisma.scholarshipRecord.create({
        data: {
          noticeId: notice.id,
          version: 1,
          record: record as Prisma.InputJsonObject,
          structuredBy: 'admin',
        },
      });
      await ctx.prisma.notice.update({
        where: { id: notice.id },
        data: { currentRecordId: rec.id },
      });
    }
    return notice;
  }

  const names = (body: { items: Array<{ name: string }> }) => body.items.map((i) => i.name);

  describe('SCH-1 목록', () => {
    it('page가 1000을 넘으면 400', async () => {
      await ctx.api().get('/scholarships?page=1001').expect(400);
      await ctx.api().get('/scholarships?page=1000').expect(200);
    });

    it('목록 조회는 필요한 컬럼만 읽는다 (본문·첨부 제외)', async () => {
      await seed({ name: 'A' });
      const spy = vi.spyOn(ctx.prisma.notice, 'findMany');
      await ctx.api().get('/scholarships').expect(200);
      const args = spy.mock.calls[0][0] as {
        select?: Record<string, unknown>;
        include?: unknown;
      };
      spy.mockRestore();
      expect(args.include).toBeUndefined();
      expect(Object.keys(args.select ?? {}).sort()).toEqual(
        ['currentRecord', 'id', 'organization', 'postedAt', 'title', 'url'].sort(),
      );
    });

    it('notices.current_record_id는 같은 공고의 레코드만 가리킬 수 있다 (DB 제약)', async () => {
      const a = await seed({ name: 'A' });
      const b = await seed({ name: 'B' });
      const recB = await ctx.prisma.scholarshipRecord.findFirstOrThrow({
        where: { noticeId: b.id },
      });
      await expect(
        ctx.prisma.notice.update({
          where: { id: a.id },
          data: { currentRecordId: recB.id },
        }),
      ).rejects.toThrow();
    });

    it('인증 없이 조회, published이고 레코드가 있는 공고만', async () => {
      await seed({ name: '게시' });
      await seed({ name: '숨김', status: 'hidden' });
      await seed({ name: '구조화만', status: 'structured' });
      await seed({ name: '레코드없음', withRecord: false });
      const res = await ctx.api().get('/scholarships').expect(200);
      expect(names(res.body)).toEqual(['게시']);
      expect(res.body).toMatchObject({ total: 1, page: 1, limit: 20 });
    });

    it('항목 필드: name·deadline·amountSummary 등, 본문은 목록에 없음', async () => {
      const notice = await seed({ name: 'A', endDate: dateOnly(5) });
      const res = await ctx.api().get('/scholarships').expect(200);
      expect(res.body.items[0]).toEqual({
        id: notice.id,
        name: 'A',
        organization: '학생지원팀',
        category: 'internal',
        applyRoute: 'school',
        deadline: new Date(`${dateOnly(5)}T23:59:59+09:00`).toISOString(),
        amountSummary: '300만원',
        url: 'https://example.com/n',
        postedAt: expect.any(String),
      });
    });

    it('deadline=open(기본)은 마감 지난 공고를 빼고, all은 포함. 마감 없는 공고는 항상 포함', async () => {
      await seed({ name: '지남', endDate: dateOnly(-3) });
      await seed({ name: '곧', endDate: dateOnly(3) });
      await seed({ name: '마감없음' });
      const open = await ctx.api().get('/scholarships').expect(200);
      expect(names(open.body)).toEqual(['곧', '마감없음']);
      const all = await ctx.api().get('/scholarships?deadline=all').expect(200);
      expect(names(all.body).sort()).toEqual(['곧', '마감없음', '지남']);
    });

    it('가장 이른 is_deadline 단계 end가 deadline', async () => {
      const notice = await seed({ name: 'A', endDate: dateOnly(10) });
      const rec = await ctx.prisma.scholarshipRecord.findFirstOrThrow({
        where: { noticeId: notice.id },
      });
      const r = rec.record as { schedule: unknown[] };
      r.schedule.push({ step: '서류', end: dateOnly(2), is_deadline: true });
      await ctx.prisma.scholarshipRecord.update({
        where: { id: rec.id },
        data: { record: r as Prisma.InputJsonObject },
      });
      const res = await ctx.api().get('/scholarships').expect(200);
      expect(res.body.items[0].deadline).toBe(
        new Date(`${dateOnly(2)}T23:59:59+09:00`).toISOString(),
      );
    });

    it('category · applyRoute 필터', async () => {
      await seed({ name: '교내', category: 'internal', applyRoute: 'school' });
      await seed({
        name: '교외추천',
        category: 'external_recommended',
        applyRoute: 'both',
      });
      await seed({
        name: '교외직접',
        category: 'external_direct',
        applyRoute: 'institution',
      });
      const byCategory = await ctx
        .api()
        .get('/scholarships?category=external_recommended')
        .expect(200);
      expect(names(byCategory.body)).toEqual(['교외추천']);
      const byRoute = await ctx.api().get('/scholarships?applyRoute=institution').expect(200);
      expect(names(byRoute.body)).toEqual(['교외직접']);
      const both = await ctx
        .api()
        .get('/scholarships?category=internal&applyRoute=both')
        .expect(200);
      expect(both.body.total).toBe(0);
    });

    it('sort=deadline은 마감 임박순(마감 없음은 뒤), sort=recent는 게시일 최신순', async () => {
      await seed({ name: '늦은마감', endDate: dateOnly(9), postedDaysAgo: 1 });
      await seed({ name: '마감없음', postedDaysAgo: 2 });
      await seed({ name: '이른마감', endDate: dateOnly(1), postedDaysAgo: 3 });
      const byDeadline = await ctx.api().get('/scholarships?sort=deadline').expect(200);
      expect(names(byDeadline.body)).toEqual(['이른마감', '늦은마감', '마감없음']);
      const recent = await ctx.api().get('/scholarships?sort=recent').expect(200);
      expect(names(recent.body)).toEqual(['늦은마감', '마감없음', '이른마감']);
    });

    it('page · limit', async () => {
      for (let i = 1; i <= 5; i++) await seed({ name: `N${i}`, endDate: dateOnly(i) });
      const p2 = await ctx.api().get('/scholarships?limit=2&page=2').expect(200);
      expect(names(p2.body)).toEqual(['N3', 'N4']);
      expect(p2.body).toMatchObject({ total: 5, page: 2, limit: 2 });
      const past = await ctx.api().get('/scholarships?limit=2&page=9').expect(200);
      expect(past.body.items).toEqual([]);
    });

    it.each([
      'category=foo',
      'applyRoute=x',
      'deadline=maybe',
      'sort=name',
      'page=0',
      'limit=101',
      'limit=abc',
      'extra=1',
    ])('잘못된 쿼리 %s → 400 VALIDATION_FAILED', async (q) => {
      const res = await ctx.api().get(`/scholarships?${q}`).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('SCH-2 상세', () => {
    it('레코드 전체·본문·첨부(이름·종류만)', async () => {
      const notice = await seed({ name: 'A', endDate: dateOnly(5) });
      const res = await ctx.api().get(`/scholarships/${notice.id}`).expect(200);
      expect(res.body).toMatchObject({
        id: notice.id,
        name: 'A',
        bodyText: '본문',
        attachments: [{ name: 'a.pdf', kind: 'pdf' }],
        record: { schema_version: '1', name: 'A' },
      });
      expect(JSON.stringify(res.body)).not.toContain('비공개 추출 텍스트');
    });

    it('게시되지 않았거나 레코드 없음 · 없는 id · uuid 아님 → 404', async () => {
      const hidden = await seed({ name: 'H', status: 'hidden' });
      const noRecord = await seed({ name: 'R', withRecord: false });
      for (const id of [hidden.id, noRecord.id, '00000000-0000-0000-0000-000000000000', 'abc']) {
        const res = await ctx.api().get(`/scholarships/${id}`).expect(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
    });
  });
});
