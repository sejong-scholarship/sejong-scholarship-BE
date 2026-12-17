import type { INestApplication } from '@nestjs/common';
import {
  type TestContext,
  PASSWORD,
  cleanUsers,
  createTestApp,
  refreshCookieOf,
  registerAndLogin,
} from './helpers.js';
import { hashToken } from '../src/auth/tokens.js';

describe('Auth (e2e)', () => {
  let ctx: TestContext;
  const EMAIL = 'student@sju.ac.kr';

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => cleanUsers(ctx));
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await (ctx.app as INestApplication).close();
  });

  const signup = (email = EMAIL, password = PASSWORD) =>
    ctx.api().post('/auth/signup').send({ email, password });

  describe('가입 AUTH-1', () => {
    it('허용 도메인이면 202, 이메일은 소문자로 저장되고 인증 메일이 간다', async () => {
      const res = await signup('Student@SJU.ac.kr').expect(202);
      expect(res.body).toEqual({ message: expect.any(String) });
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: EMAIL },
      });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.emailVerifiedAt).toBeNull();
      expect(ctx.mails).toHaveLength(1);
      expect(ctx.mails[0].link).toBe(
        `http://localhost:5173/verify-email?token=${ctx.mails[0].token}`,
      );
      // DB에는 토큰 원문이 아니라 해시만
      const row = await ctx.prisma.emailVerification.findFirstOrThrow();
      expect(row.tokenHash).toBe(hashToken(ctx.mails[0].token));
      expect(row.tokenHash).not.toBe(ctx.mails[0].token);
    });

    it('허용되지 않은 도메인은 400 EMAIL_DOMAIN_NOT_ALLOWED', async () => {
      const res = await signup('a@gmail.com').expect(400);
      expect(res.body.code).toBe('EMAIL_DOMAIN_NOT_ALLOWED');
      expect(await ctx.prisma.user.count()).toBe(0);
    });

    it.each([
      [{ email: 'not-an-email', password: PASSWORD }],
      [{ email: EMAIL, password: 'short' }],
      [{ email: EMAIL, password: 'a'.repeat(73) }],
      [{ email: EMAIL, password: PASSWORD, extra: 1 }],
      [{ email: EMAIL }],
    ])('잘못된 본문 %j → 400 VALIDATION_FAILED', async (body) => {
      const res = await ctx.api().post('/auth/signup').send(body).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('이미 있는 이메일이어도 같은 응답 (계정 존재를 드러내지 않음)', async () => {
      const first = await signup().expect(202);
      ctx.limiter.reset(); // 이메일당 1분 1회 제한을 건너뛴다
      const second = await signup(EMAIL, 'another-password-1').expect(202);
      expect(second.body).toEqual(first.body);
      expect(await ctx.prisma.user.count()).toBe(1);
    });

    it('미인증 계정에 다시 가입하면 인증 메일만 다시 (비밀번호는 그대로)', async () => {
      await signup().expect(202);
      const before = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: EMAIL },
      });
      ctx.limiter.reset();
      await signup(EMAIL, 'another-password-1').expect(202);
      expect(ctx.mails).toHaveLength(2);
      const after = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: EMAIL },
      });
      expect(after.passwordHash).toBe(before.passwordHash);
    });

    it('인증된 계정에 다시 가입하면 메일도 안 보내고 같은 응답', async () => {
      await registerAndLogin(ctx, EMAIL);
      const mailCount = ctx.mails.length;
      ctx.limiter.reset();
      await signup().expect(202);
      expect(ctx.mails).toHaveLength(mailCount);
    });
  });

  describe('메일 인증 AUTH-2', () => {
    it('인증 전 로그인은 403 EMAIL_NOT_VERIFIED', async () => {
      await signup().expect(202);
      const res = await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD })
        .expect(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('링크로 인증하면 204, 이후 로그인 가능', async () => {
      await signup().expect(202);
      await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token: ctx.mails[0].token })
        .expect(204);
      await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD })
        .expect(200);
    });

    it('한 번 쓴 링크는 다시 못 쓴다 (400 TOKEN_INVALID)', async () => {
      await signup().expect(202);
      const { token } = ctx.mails[0];
      await ctx.api().post('/auth/verify-email').send({ token }).expect(204);
      const res = await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token })
        .expect(400);
      expect(res.body.code).toBe('TOKEN_INVALID');
    });

    it('만료된 링크는 400 TOKEN_INVALID', async () => {
      await signup().expect(202);
      await ctx.prisma.emailVerification.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const res = await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token: ctx.mails[0].token })
        .expect(400);
      expect(res.body.code).toBe('TOKEN_INVALID');
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { email: EMAIL },
      });
      expect(user.emailVerifiedAt).toBeNull();
    });

    it('모르는 토큰도 같은 400 TOKEN_INVALID', async () => {
      const res = await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token: 'nope' })
        .expect(400);
      expect(res.body.code).toBe('TOKEN_INVALID');
    });

    it('재발송 AUTH-3: 항상 202, 미인증 계정에만 메일', async () => {
      await signup().expect(202);
      ctx.limiter.reset();
      await ctx
        .api()
        .post('/auth/resend-verification')
        .send({ email: EMAIL })
        .expect(202);
      expect(ctx.mails).toHaveLength(2);
      ctx.limiter.reset();
      await ctx
        .api()
        .post('/auth/resend-verification')
        .send({ email: 'nobody@sju.ac.kr' })
        .expect(202);
      expect(ctx.mails).toHaveLength(2);
    });
  });

  describe('로그인 AUTH-4', () => {
    it('성공: access 토큰 + HttpOnly refresh 쿠키', async () => {
      const { accessToken } = await registerAndLogin(ctx, EMAIL);
      expect(accessToken.split('.')).toHaveLength(3);
      const res = await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD })
        .expect(200);
      expect(res.body.expiresIn).toBe(900);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find(
        (c) => c.startsWith('sjs_refresh='),
      );
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Path=\/auth/);
      expect(cookie).toMatch(/SameSite=Lax/);
      expect(cookie).not.toMatch(/Secure/);
    });

    it('틀린 비밀번호·없는 계정은 같은 401 INVALID_CREDENTIALS', async () => {
      await registerAndLogin(ctx, EMAIL);
      const wrong = await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: 'wrong-password-1' })
        .expect(401);
      const none = await ctx
        .api()
        .post('/auth/login')
        .send({ email: 'x@sju.ac.kr', password: PASSWORD })
        .expect(401);
      expect(wrong.body).toEqual(none.body);
      expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
    });

    it('이메일+IP당 10분 10회를 넘으면 429 RATE_LIMITED', async () => {
      for (let i = 0; i < 10; i++) {
        await ctx
          .api()
          .post('/auth/login')
          .send({ email: EMAIL, password: 'wrong-password-1' })
          .expect(401);
      }
      const res = await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: 'wrong-password-1' })
        .expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });
  });

  describe('요청 제한 (가입·재발송)', () => {
    it('같은 이메일은 1분에 1회 → 429', async () => {
      await signup().expect(202);
      const res = await signup().expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
      await ctx
        .api()
        .post('/auth/resend-verification')
        .send({ email: EMAIL })
        .expect(429);
    });

    it('IP당 10분 10회 → 429', async () => {
      for (let i = 0; i < 10; i++)
        await signup(`user${i}@sju.ac.kr`).expect(202);
      await signup('user10@sju.ac.kr').expect(429);
    });
  });

  describe('refresh AUTH-5 · 로그아웃 AUTH-6', () => {
    it('쿠키가 없으면 401 REFRESH_INVALID', async () => {
      const res = await ctx.api().post('/auth/refresh').expect(401);
      expect(res.body.code).toBe('REFRESH_INVALID');
    });

    it('회전: 새 access와 새 refresh, 옛 refresh는 폐기', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      const res = await ctx
        .api()
        .post('/auth/refresh')
        .set('Cookie', cookie)
        .expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      const next = refreshCookieOf(res.headers['set-cookie']);
      expect(next).not.toBe(cookie);
      await ctx.api().post('/auth/refresh').set('Cookie', next).expect(200);
    });

    it('이미 교체된 refresh를 다시 쓰면 401, 같은 family 전부 폐기', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      const rotated = await ctx
        .api()
        .post('/auth/refresh')
        .set('Cookie', cookie)
        .expect(200);
      const next = refreshCookieOf(rotated.headers['set-cookie']);
      // 재사용
      const reuse = await ctx
        .api()
        .post('/auth/refresh')
        .set('Cookie', cookie)
        .expect(401);
      expect(reuse.body.code).toBe('REFRESH_INVALID');
      // 정상이던 새 토큰도 폐기됨
      await ctx.api().post('/auth/refresh').set('Cookie', next).expect(401);
      const live = await ctx.prisma.refreshToken.count({
        where: { revokedAt: null },
      });
      expect(live).toBe(0);
    });

    it('재사용 감지는 다른 로그인(family)의 토큰은 건드리지 않는다', async () => {
      const a = await registerAndLogin(ctx, EMAIL);
      const other = await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: PASSWORD })
        .expect(200);
      const otherCookie = refreshCookieOf(other.headers['set-cookie']);
      await ctx.api().post('/auth/refresh').set('Cookie', a.cookie).expect(200);
      await ctx.api().post('/auth/refresh').set('Cookie', a.cookie).expect(401);
      await ctx
        .api()
        .post('/auth/refresh')
        .set('Cookie', otherCookie)
        .expect(200);
    });

    it('만료된 refresh는 401', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      await ctx.prisma.refreshToken.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await ctx.api().post('/auth/refresh').set('Cookie', cookie).expect(401);
    });

    it('로그아웃: 204, 쿠키 삭제, 이후 그 refresh는 못 씀', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      const res = await ctx
        .api()
        .post('/auth/logout')
        .set('Cookie', cookie)
        .expect(204);
      expect((res.headers['set-cookie'] as unknown as string[])[0]).toMatch(
        /sjs_refresh=;/,
      );
      await ctx.api().post('/auth/refresh').set('Cookie', cookie).expect(401);
    });

    it('쿠키 없는 로그아웃도 204', async () => {
      await ctx.api().post('/auth/logout').expect(204);
    });

    it('DB에는 refresh 원문이 아니라 해시만', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      const raw = cookie.split('=')[1];
      const row = await ctx.prisma.refreshToken.findFirstOrThrow();
      expect(row.tokenHash).toBe(hashToken(raw));
    });
  });

  describe('CORS', () => {
    it('FR_ORIGIN만 허용하고 credentials 허용', async () => {
      const ok = await ctx
        .api()
        .options('/auth/login')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST');
      expect(ok.headers['access-control-allow-origin']).toBe(
        'http://localhost:5173',
      );
      expect(ok.headers['access-control-allow-credentials']).toBe('true');
      const bad = await ctx
        .api()
        .options('/auth/login')
        .set('Origin', 'http://evil.example')
        .set('Access-Control-Request-Method', 'POST');
      expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
