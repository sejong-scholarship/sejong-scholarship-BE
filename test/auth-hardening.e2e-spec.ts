import {
  type TestContext,
  PASSWORD,
  cleanUsers,
  createTestApp,
  refreshCookieOf,
  registerAndLogin,
} from './helpers.js';

const EMAIL = 'student@sju.ac.kr';

describe('Auth 강화 (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => cleanUsers(ctx));
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await ctx.app.close();
  });

  const refresh = (cookie: string) => ctx.api().post('/auth/refresh').set('Cookie', cookie);
  const clears = (setCookie: unknown) =>
    ((setCookie as string[] | undefined) ?? []).some((c) => c.startsWith('sjs_refresh=;'));

  describe('동시 refresh', () => {
    it('같은 토큰으로 동시에 2번 → 승자 200, 패자 401 (쿠키 안 지움, family 유지). 반복해도 같다', async () => {
      for (let i = 0; i < 8; i++) {
        ctx.limiter.reset();
        await ctx.prisma.user.deleteMany();
        const { cookie } = await registerAndLogin(ctx, EMAIL);
        const [a, b] = await Promise.all([refresh(cookie), refresh(cookie)]);
        const results = [a, b].sort((x, y) => x.status - y.status);
        expect(results.map((r) => r.status)).toEqual([200, 401]);
        const [winner, loser] = results;
        expect(loser.body.code).toBe('REFRESH_INVALID');
        expect(clears(loser.headers['set-cookie'])).toBe(false);
        // 패자 때문에 family가 폐기되지 않았다: 승자의 새 토큰이 유효
        const next = refreshCookieOf(winner.headers['set-cookie']);
        await refresh(next).expect(200);
      }
    });

    it('교체 후 10초 이내 순차 재사용도 401만, family 유지·쿠키 유지', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      const win = await refresh(cookie).expect(200);
      const next = refreshCookieOf(win.headers['set-cookie']);
      const lose = await refresh(cookie).expect(401);
      expect(lose.body.code).toBe('REFRESH_INVALID');
      expect(clears(lose.headers['set-cookie'])).toBe(false);
      expect(await ctx.prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(1);
      await refresh(next).expect(200);
    });

    it('교체 후 10초가 지난 재사용 → family 전체 폐기 + 쿠키 삭제 + 401', async () => {
      const { cookie } = await registerAndLogin(ctx, EMAIL);
      const win = await refresh(cookie).expect(200);
      const next = refreshCookieOf(win.headers['set-cookie']);
      ctx.clock.offsetMs = 11_000;
      const reuse = await refresh(cookie).expect(401);
      expect(reuse.body.code).toBe('REFRESH_INVALID');
      expect(clears(reuse.headers['set-cookie'])).toBe(true);
      expect(await ctx.prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
      await refresh(next).expect(401);
    });
  });

  describe('미인증 계정 선점', () => {
    const attackerPw = 'attacker-password-1';
    const victimPw = 'victim-password-123';
    const signup = async (password: string) => {
      ctx.limiter.reset();
      await ctx.api().post('/auth/signup').send({ email: EMAIL, password }).expect(202);
      return ctx.mails[ctx.mails.length - 1].token;
    };
    const verify = (token: string, password: string) =>
      ctx.api().post('/auth/verify-email').send({ token, password });
    const login = (password: string) =>
      ctx.api().post('/auth/login').send({ email: EMAIL, password });
    // 메일함 주인(피해자)은 두 링크를 모두 열 수 있지만 자기 비밀번호만 안다
    const onlyVictimOpens = async (attackerToken: string, victimToken: string) => {
      const res = await verify(attackerToken, victimPw).expect(400);
      expect(res.body.code).toBe('PASSWORD_MISMATCH');
      await verify(victimToken, victimPw).expect(204);
      // 남은 링크는 맞는 비밀번호로도 못 쓴다
      const late = await verify(attackerToken, attackerPw).expect(400);
      expect(late.body.code).toBe('TOKEN_INVALID');
      await login(attackerPw).expect(401);
      await login(victimPw).expect(200);
    };

    it('공격자가 먼저 가입해도 피해자 링크·비밀번호만 계정을 연다', async () => {
      const attacker = await signup(attackerPw);
      const victim = await signup(victimPw);
      await onlyVictimOpens(attacker, victim);
    });

    it('공격자가 나중에 가입해도 먼저 가입한 피해자의 링크·비밀번호가 유효하다', async () => {
      const victim = await signup(victimPw);
      const attacker = await signup(attackerPw);
      await onlyVictimOpens(attacker, victim);
    });

    it('재발송 링크도 가장 최근 가입 요청의 비밀번호를 쓴다', async () => {
      await ctx
        .api()
        .post('/auth/signup')
        .send({ email: EMAIL, password: 'attacker-password-1' })
        .expect(202);
      ctx.limiter.reset();
      await ctx
        .api()
        .post('/auth/signup')
        .send({ email: EMAIL, password: 'victim-password-123' })
        .expect(202);
      ctx.limiter.reset();
      await ctx.api().post('/auth/resend-verification').send({ email: EMAIL }).expect(202);
      await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token: ctx.mails[2].token, password: 'victim-password-123' })
        .expect(204);
      await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: 'attacker-password-1' })
        .expect(401);
      await ctx
        .api()
        .post('/auth/login')
        .send({ email: EMAIL, password: 'victim-password-123' })
        .expect(200);
    });
  });

  describe('메일 발송은 응답을 막지 않는다', () => {
    it('가입·재발송 응답이 발송 지연을 기다리지 않는다', async () => {
      ctx.mailDelay.ms = 1500;
      let t = Date.now();
      await ctx.api().post('/auth/signup').send({ email: EMAIL, password: PASSWORD }).expect(202);
      expect(Date.now() - t).toBeLessThan(1000);
      ctx.limiter.reset();
      t = Date.now();
      await ctx.api().post('/auth/resend-verification').send({ email: EMAIL }).expect(202);
      expect(Date.now() - t).toBeLessThan(1000);
      expect(ctx.mails).toHaveLength(2);
    });

    it('발송이 실패해도 같은 202', async () => {
      ctx.mailDelay.fail = true;
      await ctx.api().post('/auth/signup').send({ email: EMAIL, password: PASSWORD }).expect(202);
    });
  });

  describe('요청 제한', () => {
    it('로그인: 이메일이 달라도 같은 IP는 10분 50회 → 429', async () => {
      for (let i = 0; i < 50; i++) {
        await ctx
          .api()
          .post('/auth/login')
          .send({ email: `u${i}@sju.ac.kr`, password: 'wrong-password-1' })
          .expect(401);
      }
      const res = await ctx
        .api()
        .post('/auth/login')
        .send({ email: 'u50@sju.ac.kr', password: 'wrong-password-1' })
        .expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });

    it('DELETE /me 비밀번호 확인은 사용자별 10분 10회 → 429', async () => {
      const { accessToken } = await registerAndLogin(ctx, EMAIL);
      for (let i = 0; i < 10; i++) {
        await ctx
          .api()
          .delete('/me')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ password: 'wrong-password-1' })
          .expect(401);
      }
      const res = await ctx
        .api()
        .delete('/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ password: 'wrong-password-1' })
        .expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });
  });
});
