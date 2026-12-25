import { type TestContext, adminLogin, createTestApp } from './helpers.js';
import { makePdf } from './pdf-fixture.js';

let AUTH = '';

describe('Admin notices (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    AUTH = await adminLogin(ctx.api);
  });
  const clean = async () => {
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
  };
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    await ctx.app.close();
  });

  const create = () => ctx.api().post('/admin/notices').set('Authorization', AUTH);

  describe('인증', () => {
    it.each([
      ['POST', '/admin/notices'],
      ['GET', '/admin/notices'],
      ['GET', '/admin/notices/00000000-0000-0000-0000-000000000000'],
      ['PATCH', '/admin/notices/00000000-0000-0000-0000-000000000000/status'],
    ])('키 없이 %s %s → 404', async (method, url) => {
      await ctx.api()[method.toLowerCase() as 'get'](url).expect(404);
    });

    it('키 없으면 잘못된 업로드도 404 (파일을 읽기 전에 거절)', async () => {
      await ctx
        .api()
        .post('/admin/notices')
        .field('title', 't')
        .attach('files', Buffer.from('x'), 'a.pdf')
        .expect(404);
    });
  });

  describe('ADN-1 등록', () => {
    it('본문만으로 등록: source=manual, application, collected', async () => {
      const res = await create()
        .field('title', ' 2027 장학 ')
        .field('organization', '학생지원팀')
        .field('url', 'https://example.com/n/1')
        .field('bodyText', '본문입니다')
        .expect(201);
      expect(res.body).toMatchObject({
        source: 'manual',
        title: '2027 장학',
        organization: '학생지원팀',
        url: 'https://example.com/n/1',
        noticeType: 'application',
        status: 'collected',
        needsReview: false,
        currentRecordId: null,
        bodyText: '본문입니다',
        attachments: [],
      });
      expect(res.body.sourceId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('PDF 정상: 텍스트 추출해 attachments[].text에 저장, 원본은 저장 안 함', async () => {
      const pdf = makePdf(['Scholarship Guide', 'Deadline 2027-01-31']);
      const res = await create()
        .field('title', 't')
        .field('bodyText', 'b')
        .attach('files', pdf, '공고문.pdf')
        .attach('files', makePdf(['Second file']), 'b.pdf')
        .expect(201);
      expect(res.body.attachments).toEqual([
        {
          name: '공고문.pdf',
          kind: 'pdf',
          text: 'Scholarship Guide\nDeadline 2027-01-31',
        },
        { name: 'b.pdf', kind: 'pdf', text: 'Second file' },
      ]);
      const row = await ctx.prisma.notice.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(JSON.stringify(row.attachments)).not.toContain(pdf.toString('base64').slice(0, 40));
      expect(row.contentHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('files[] 이름도 받는다', async () => {
      const res = await create()
        .field('title', 't')
        .field('bodyText', 'b')
        .attach('files[]', makePdf(['X']), 'a.pdf')
        .expect(201);
      expect(res.body.attachments).toHaveLength(1);
    });

    it('가짜 PDF(확장자·Content-Type만 PDF)는 400 FILE_REJECTED, 공고도 안 생김', async () => {
      const res = await create()
        .field('title', 't')
        .field('bodyText', 'b')
        .attach('files', Buffer.from('<html>not a pdf</html>'), {
          filename: 'fake.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);
      expect(res.body.code).toBe('FILE_REJECTED');
      expect(await ctx.prisma.notice.count()).toBe(0);
    });

    it('매직바이트만 맞고 내용이 깨진 PDF도 400 FILE_REJECTED', async () => {
      const res = await create()
        .field('title', 't')
        .field('bodyText', 'b')
        .attach('files', Buffer.from('%PDF-1.4\ngarbage'), 'broken.pdf')
        .expect(400);
      expect(res.body.code).toBe('FILE_REJECTED');
    });

    it('20MB 초과는 400 FILE_REJECTED', async () => {
      const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(20 * 1024 * 1024)]);
      const res = await create()
        .field('title', 't')
        .field('bodyText', 'b')
        .attach('files', big, 'big.pdf')
        .expect(400);
      expect(res.body.code).toBe('FILE_REJECTED');
    });

    it('파일 4개는 400 FILE_REJECTED', async () => {
      let req = create().field('title', 't').field('bodyText', 'b');
      for (let i = 0; i < 4; i++) req = req.attach('files', makePdf(['x']), `${i}.pdf`);
      const res = await req.expect(400);
      expect(res.body.code).toBe('FILE_REJECTED');
    });

    it.each([
      ['title 없음', { bodyText: 'b' }],
      ['bodyText 없음', { title: 't' }],
      ['url 형식 오류', { title: 't', bodyText: 'b', url: 'javascript:alert(1)' }],
      ['모르는 필드', { title: 't', bodyText: 'b', source: 'sejong_board' }],
    ])('%s → 400 VALIDATION_FAILED', async (_name, fields) => {
      let req = create();
      for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
      const res = await req.expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('ADN-2 · ADN-3 조회', () => {
    const seed = (title: string, status: 'collected' | 'hidden' | 'published', source = 'manual') =>
      ctx.prisma.notice.create({
        data: {
          source,
          sourceId: `${title}-${Math.random()}`,
          title,
          noticeType: 'application',
          bodyText: 'b',
          contentHash: 'h',
          status,
          postedAt: new Date(),
          fetchedAt: new Date(),
        },
      });

    it('상태·출처·제목 검색·페이지', async () => {
      await seed('Alpha 장학', 'collected');
      await seed('beta 장학', 'hidden');
      await seed('Gamma', 'collected', 'sejong_board');
      const get = (q: string) => ctx.api().get(`/admin/notices?${q}`).set('Authorization', AUTH);
      expect((await get('').then((r) => r.body)).total).toBe(3);
      expect(
        (await get('status=hidden').then((r) => r.body)).items.map(
          (i: { title: string }) => i.title,
        ),
      ).toEqual(['beta 장학']);
      expect((await get('source=sejong_board').then((r) => r.body)).total).toBe(1);
      expect((await get('q=ALPHA').then((r) => r.body)).total).toBe(1);
      const paged = await get('limit=2&page=2').then((r) => r.body);
      expect(paged).toMatchObject({ total: 3, page: 2, limit: 2 });
      expect(paged.items).toHaveLength(1);
      await get('status=nope').expect(400);
    });

    it('상세에 구조화 버전 목록 (최신 먼저), 없는 id·uuid 아님은 404', async () => {
      const n = await seed('A', 'collected');
      for (const version of [1, 2]) {
        await ctx.prisma.scholarshipRecord.create({
          data: {
            noticeId: n.id,
            version,
            record: { name: `v${version}` },
            structuredBy: 'llm',
            model: 'm',
          },
        });
      }
      const res = await ctx
        .api()
        .get(`/admin/notices/${n.id}`)
        .set('Authorization', AUTH)
        .expect(200);
      expect(res.body.bodyText).toBe('b');
      expect(res.body.records.map((r: { version: number }) => r.version)).toEqual([2, 1]);
      await ctx
        .api()
        .get('/admin/notices/00000000-0000-0000-0000-000000000000')
        .set('Authorization', AUTH)
        .expect(404);
      await ctx.api().get('/admin/notices/abc').set('Authorization', AUTH).expect(404);
    });
  });

  describe('ADN-4 상태 변경', () => {
    const patch = (id: string, body: object) =>
      ctx.api().patch(`/admin/notices/${id}/status`).set('Authorization', AUTH).send(body);
    const seed = () =>
      ctx.prisma.notice.create({
        data: {
          source: 'manual',
          sourceId: String(Math.random()),
          title: 't',
          noticeType: 'application',
          bodyText: 'b',
          contentHash: 'h',
          fetchedAt: new Date(),
        },
      });

    it('구조화 결과 없이 published → 409 NO_RECORD, 상태 그대로', async () => {
      const n = await seed();
      const res = await patch(n.id, { status: 'published' }).expect(409);
      expect(res.body.code).toBe('NO_RECORD');
      expect((await ctx.prisma.notice.findUniqueOrThrow({ where: { id: n.id } })).status).toBe(
        'collected',
      );
    });

    it('current_record_id가 있으면 published 가능, hidden에는 사유 저장', async () => {
      const n = await seed();
      const rec = await ctx.prisma.scholarshipRecord.create({
        data: {
          noticeId: n.id,
          version: 1,
          record: { name: 'x' },
          structuredBy: 'admin',
        },
      });
      await ctx.prisma.notice.update({
        where: { id: n.id },
        data: { currentRecordId: rec.id },
      });
      const pub = await patch(n.id, { status: 'published' }).expect(200);
      expect(pub.body).toMatchObject({
        status: 'published',
        statusReason: null,
      });
      const hid = await patch(n.id, {
        status: 'hidden',
        reason: '중복 공고',
      }).expect(200);
      expect(hid.body).toMatchObject({
        status: 'hidden',
        statusReason: '중복 공고',
      });
    });

    it('record 없는 공고도 hidden은 가능', async () => {
      const n = await seed();
      await patch(n.id, { status: 'hidden' }).expect(200);
    });

    it('없는 공고 404, 잘못된 status·모르는 필드 400', async () => {
      const n = await seed();
      await patch('00000000-0000-0000-0000-000000000000', {
        status: 'hidden',
      }).expect(404);
      await patch(n.id, { status: 'structured' }).expect(400);
      await patch(n.id, { status: 'hidden', extra: 1 }).expect(400);
      await patch(n.id, {}).expect(400);
    });
  });
});
