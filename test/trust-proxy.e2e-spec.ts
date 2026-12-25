import { type TestContext, createTestApp } from './helpers.js';

function trustProxyOf(ctx: TestContext): unknown {
  return (ctx.app.getHttpAdapter().getInstance() as { get(name: string): unknown }).get(
    'trust proxy',
  );
}

describe('trust proxy (e2e)', () => {
  it('기본(0)은 X-Forwarded-For를 믿지 않는다', async () => {
    const ctx = await createTestApp();
    expect(trustProxyOf(ctx)).toBeFalsy();
    // 헤더를 바꿔도 같은 IP로 집계되어 이메일당 제한이 아닌 IP 제한에 걸린다
    for (let i = 0; i < 10; i++) {
      await ctx
        .api()
        .post('/auth/signup')
        .set('X-Forwarded-For', `10.0.0.${i}`)
        .send({ email: `u${i}@sju.ac.kr`, password: 'correct-horse-battery' })
        .expect(202);
    }
    await ctx
      .api()
      .post('/auth/signup')
      .set('X-Forwarded-For', '10.0.1.1')
      .send({ email: 'u99@sju.ac.kr', password: 'correct-horse-battery' })
      .expect(429);
    await ctx.prisma.user.deleteMany();
    await ctx.app.close();
  });
});
