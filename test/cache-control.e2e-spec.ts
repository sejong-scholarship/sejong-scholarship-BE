import {
  type TestContext,
  adminLogin,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

describe('개인 응답 Cache-Control (e2e)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await cleanUsers(ctx);
  });
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await ctx.app.close();
  });

  const noStore = (res: { headers: Record<string, string> }) => {
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['pragma']).toBe('no-cache');
  };

  it('/me 성공 응답', async () => {
    const { accessToken } = await registerAndLogin(ctx, 'cc1@example.com');
    noStore(
      await ctx
        .api()
        .get('/me/profile')
        .set('Authorization', `Bearer ${accessToken}`),
    );
  });

  it('/me 401·404', async () => {
    noStore(await ctx.api().get('/me/profile').expect(401));
    const { accessToken } = await registerAndLogin(ctx, 'cc2@example.com');
    noStore(
      await ctx
        .api()
        .get('/me/없는경로')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(404),
    );
  });

  it('/me 403 (재학생 인증 전)', async () => {
    const { accessToken } = await registerAndLogin(
      ctx,
      'cc3@example.com',
      undefined,
      false,
    );
    noStore(
      await ctx
        .api()
        .post('/me/calendar.ics')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ scholarshipIds: ['11111111-1111-4111-8111-111111111111'] })
        .expect(403),
    );
  });

  it('/auth 응답과 에러', async () => {
    noStore(
      await ctx
        .api()
        .post('/auth/login')
        .send({ email: 'x@example.com', password: 'wrong-password-123' })
        .expect(401),
    );
    noStore(await ctx.api().post('/auth/login').send({}).expect(400));
  });

  it('/admin 응답과 에러 (헤더 없음 404, 토큰 있음 200)', async () => {
    noStore(await ctx.api().get('/admin/notices').expect(404));
    noStore(
      await ctx
        .api()
        .get('/admin/notices')
        .set('Authorization', await adminLogin(ctx.api)),
    );
  });

  it('공개 /scholarships·/health 에는 붙이지 않는다', async () => {
    for (const p of ['/scholarships', '/health']) {
      const res = await ctx.api().get(p);
      expect(res.headers['pragma']).toBeUndefined();
      expect(res.headers['cache-control'] ?? '').not.toContain('no-store');
    }
  });
});
