import type { INestApplication } from '@nestjs/common';
import { cleanUsers, createTestApp, PASSWORD, type TestContext } from './helpers.js';

// ConfigModule이 AppModule을 불러올 때 env를 읽으므로 import보다 먼저 바꾼다
vi.hoisted(() => {
  process.env.EMAIL_VERIFICATION_ENABLED = 'false';
});

describe('메일 인증 끔 (EMAIL_VERIFICATION_ENABLED=false, e2e)', () => {
  let ctx: TestContext;
  const EMAIL = 'student@sju.ac.kr';

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => cleanUsers(ctx));
  afterAll(async () => {
    delete process.env.EMAIL_VERIFICATION_ENABLED;
    await ctx.prisma.user.deleteMany();
    await (ctx.app as INestApplication).close();
  });

  const signup = (email = EMAIL, password = PASSWORD) =>
    ctx.api().post('/auth/signup').send({ email, password });
  const login = (email = EMAIL, password = PASSWORD) =>
    ctx.api().post('/auth/login').send({ email, password });

  it('가입하면 메일 없이 바로 로그인된다. 확인 안 된 학교 메일은 자동 재학생 인증을 하지 않는다', async () => {
    const res = await signup().expect(202);
    expect(res.body.verificationRequired).toBe(false);
    expect(ctx.mails).toHaveLength(0);
    await login().expect(200);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    expect(user.studentVerifiedAt).toBeNull();
  });

  it('이미 있는 계정에 가입해도 같은 응답이고 비밀번호는 바뀌지 않는다', async () => {
    const first = await signup().expect(202);
    ctx.limiter.reset();
    const second = await signup(EMAIL, 'another-password-1').expect(202);
    expect(second.body).toEqual(first.body);
    await login(EMAIL, 'another-password-1').expect(401);
    await login().expect(200);
  });

  it('인증을 켰을 때 미인증으로 남은 계정은 다시 가입하면 열린다', async () => {
    await ctx.prisma.user.create({ data: { email: EMAIL, passwordHash: 'old' } });
    await signup().expect(202);
    await login().expect(200);
  });

  it('학교 메일 인증은 바로 통과하고 주소는 저장하지 않는다. 학교 메일이 아니면 400', async () => {
    await signup('a@gmail.com').expect(202);
    const token = (await login('a@gmail.com').expect(200)).body.accessToken as string;
    const request = (sjuEmail: string) =>
      ctx
        .api()
        .post('/me/student-verification/email')
        .set('Authorization', `Bearer ${token}`)
        .send({ sjuEmail });
    await request('x@gmail.com').expect(400);
    const res = await request(EMAIL).expect(202);
    expect(res.body.verificationRequired).toBe(false);
    expect(ctx.mails).toHaveLength(0);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { email: 'a@gmail.com' } });
    expect(user.studentVerifiedAt).not.toBeNull();
    expect(user.studentVerificationMethod).toBe('sju_email');
    expect(user.sjuEmail).toBeNull();
  });
});
