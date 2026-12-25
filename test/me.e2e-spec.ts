import { JwtService } from '@nestjs/jwt';
import {
  PASSWORD,
  type TestContext,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

const profile = () => ({
  enrollment_status: 'enrolled',
  grade_level: 3,
  departments: ['computer_science'],
  terms: [
    {
      year: 2026,
      semester: 1,
      status: 'enrolled',
      regular: true,
      gpa: 4.0,
      credits: 18,
    },
  ],
  receipts: [],
  residence: { sido: '서울', sigungu: '광진구' },
});

describe('Me (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => cleanUsers(ctx));
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await ctx.app.close();
  });

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  describe('인증', () => {
    it.each([
      ['GET', '/me'],
      ['GET', '/me/profile'],
      ['PUT', '/me/profile'],
      ['DELETE', '/me'],
    ])('토큰 없이 %s %s → 401 UNAUTHORIZED', async (method, url) => {
      const res = await ctx.api()[method.toLowerCase() as 'get'](url).expect(401);
      expect(res.body.code).toBe('UNAUTHORIZED');
    });

    it('잘못된 토큰 · 다른 키로 서명한 토큰 · 만료 토큰은 401', async () => {
      await ctx.api().get('/me').set(bearer('garbage')).expect(401);
      const jwt = new JwtService({ secret: 'x'.repeat(40) });
      const forged = jwt.sign({ sub: '00000000-0000-0000-0000-000000000000' });
      await ctx.api().get('/me').set(bearer(forged)).expect(401);
      const { userId } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const real = new JwtService({ secret: process.env.JWT_SECRET });
      const expired = real.sign({ sub: userId }, { expiresIn: -10 });
      await ctx.api().get('/me').set(bearer(expired)).expect(401);
    });

    it('GET /me는 id·email·createdAt·studentVerification만 (비밀번호 해시 없음)', async () => {
      const { accessToken, userId } = await registerAndLogin(
        ctx,
        'A@sju.ac.kr',
      );
      const res = await ctx
        .api()
        .get('/me')
        .set(bearer(accessToken))
        .expect(200);
      expect(res.body).toEqual({
        id: userId,
        email: 'a@sju.ac.kr',
        createdAt: expect.any(String),
        studentVerification: {
          method: 'sju_email',
          verifiedAt: expect.any(String),
        },
      });
    });
  });

  describe('프로필', () => {
    it('저장 전 조회는 404', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const res = await ctx.api().get('/me/profile').set(bearer(accessToken)).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('저장(200) 후 같은 내용 조회, 다시 저장하면 교체', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const put = await ctx
        .api()
        .put('/me/profile')
        .set(bearer(accessToken))
        .send(profile())
        .expect(200);
      expect(put.body).toEqual(profile());
      const got = await ctx.api().get('/me/profile').set(bearer(accessToken)).expect(200);
      expect(got.body).toEqual(profile());

      const next = { ...profile(), grade_level: 4 };
      await ctx.api().put('/me/profile').set(bearer(accessToken)).send(next).expect(200);
      const again = await ctx.api().get('/me/profile').set(bearer(accessToken)).expect(200);
      expect(again.body.grade_level).toBe(4);
      expect(await ctx.prisma.profile.count()).toBe(1);
    });

    it('client_only가 있으면 400 SENSITIVE_FIELD_REJECTED, 저장 안 됨', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const res = await ctx
        .api()
        .put('/me/profile')
        .set(bearer(accessToken))
        .send({ ...profile(), client_only: { income_bracket: 3 } })
        .expect(400);
      expect(res.body.code).toBe('SENSITIVE_FIELD_REJECTED');
      expect(await ctx.prisma.profile.count()).toBe(0);
    });

    it('스키마에 맞지 않으면 400 VALIDATION_FAILED', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const res = await ctx
        .api()
        .put('/me/profile')
        .set(bearer(accessToken))
        .send({ ...profile(), grade_level: 99 })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('같은 정규학기 중복 행 · 등록되지 않은 학과 코드는 400 VALIDATION_FAILED', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'dup@sju.ac.kr');
      const base = profile();
      const dup = { ...base, terms: [base.terms[0], { ...base.terms[0], gpa: 3.0 }] };
      const noDept = { ...base, departments: ['no_such_department'] };
      for (const body of [dup, noDept]) {
        const res = await ctx.api().put('/me/profile').set(bearer(accessToken)).send(body).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      await ctx.api().get('/me/profile').set(bearer(accessToken)).expect(404);
    });

    it('남의 프로필은 볼 수도 덮어쓸 수도 없다 (ID는 토큰에서만)', async () => {
      const a = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const b = await registerAndLogin(ctx, 'b@sju.ac.kr');
      await ctx.api().put('/me/profile').set(bearer(a.accessToken)).send(profile()).expect(200);
      // b는 자기 프로필이 없다
      await ctx.api().get('/me/profile').set(bearer(b.accessToken)).expect(404);
      // b가 저장해도 a 것은 그대로
      await ctx
        .api()
        .put('/me/profile')
        .set(bearer(b.accessToken))
        .send({ ...profile(), grade_level: 1 })
        .expect(200);
      const aProfile = await ctx.api().get('/me/profile').set(bearer(a.accessToken)).expect(200);
      expect(aProfile.body.grade_level).toBe(3);
      // 사용자 ID를 URL로 지정하는 경로는 없다
      await ctx.api().get(`/me/${a.userId}/profile`).set(bearer(b.accessToken)).expect(404);
    });
  });

  describe('탈퇴 ME-4', () => {
    it('비밀번호가 틀리면 401, 계정은 그대로', async () => {
      const { accessToken, userId } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      const res = await ctx
        .api()
        .delete('/me')
        .set(bearer(accessToken))
        .send({ password: 'wrong-password-1' })
        .expect(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
      expect(
        (await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } })).deletedAt,
      ).toBeNull();
    });

    it('비밀번호 없으면 400', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      await ctx.api().delete('/me').set(bearer(accessToken)).send({}).expect(400);
    });

    it('탈퇴하면 프로필·토큰 삭제, 이메일 치환, 이후 토큰·로그인·refresh 모두 불가', async () => {
      const { accessToken, userId, cookie } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      await ctx.api().put('/me/profile').set(bearer(accessToken)).send(profile()).expect(200);

      await ctx
        .api()
        .delete('/me')
        .set(bearer(accessToken))
        .send({ password: PASSWORD })
        .expect(204);

      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(user.email).toBe(`deleted+${userId}@invalid`);
      expect(user.deletedAt).not.toBeNull();
      expect(await ctx.prisma.profile.count()).toBe(0);
      expect(await ctx.prisma.refreshToken.count()).toBe(0);

      await ctx.api().get('/me').set(bearer(accessToken)).expect(401);
      await ctx.api().post('/auth/refresh').set('Cookie', cookie).expect(401);
      await ctx
        .api()
        .post('/auth/login')
        .send({ email: 'a@sju.ac.kr', password: PASSWORD })
        .expect(401);
    });

    it('탈퇴 후 같은 이메일로 다시 가입할 수 있다', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@sju.ac.kr');
      await ctx
        .api()
        .delete('/me')
        .set(bearer(accessToken))
        .send({ password: PASSWORD })
        .expect(204);
      ctx.limiter.reset();
      const again = await registerAndLogin(ctx, 'a@sju.ac.kr');
      await ctx.api().get('/me').set(bearer(again.accessToken)).expect(200);
    });
  });
});
