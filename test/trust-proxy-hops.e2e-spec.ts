import { type TestContext, createTestApp } from './helpers.js';

// ConfigModule이 import 시점에 env를 검증하므로 import보다 먼저 설정한다
vi.hoisted(() => {
  process.env.TRUST_PROXY_HOPS = '1';
});

describe('trust proxy — TRUST_PROXY_HOPS=1 (e2e)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await ctx.app.close();
  });

  it('숫자 1로 설정된다 (true 아님)', () => {
    const app = ctx.app.getHttpAdapter().getInstance() as {
      get(name: string): unknown;
    };
    expect(app.get('trust proxy')).toBe(1);
  });

  it('X-Forwarded-For의 클라이언트 IP로 요청 제한을 센다', async () => {
    for (let i = 0; i < 10; i++) {
      await ctx
        .api()
        .post('/auth/signup')
        .set('X-Forwarded-For', '203.0.113.7')
        .send({ email: `u${i}@sju.ac.kr`, password: 'correct-horse-battery' })
        .expect(202);
    }
    await ctx
      .api()
      .post('/auth/signup')
      .set('X-Forwarded-For', '203.0.113.7')
      .send({ email: 'u99@sju.ac.kr', password: 'correct-horse-battery' })
      .expect(429);
    // 다른 클라이언트 IP는 영향 없음
    await ctx
      .api()
      .post('/auth/signup')
      .set('X-Forwarded-For', '203.0.113.8')
      .send({ email: 'u98@sju.ac.kr', password: 'correct-horse-battery' })
      .expect(202);
  });
});
