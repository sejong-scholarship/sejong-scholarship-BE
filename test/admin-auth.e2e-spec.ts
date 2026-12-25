import { JwtService } from '@nestjs/jwt';
import { AdminAuthService } from '../src/admin/auth/admin-auth.service.js';
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  type TestContext,
  adminLogin,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

const WRONG_MESSAGE = '아이디 또는 비밀번호가 올바르지 않습니다';

describe('Admin auth (e2e)', () => {
  let ctx: TestContext;
  const jwt = new JwtService();

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => ctx.limiter.reset());
  afterAll(async () => {
    await cleanUsers(ctx);
    await ctx.app.close();
  });

  const login = (body: object) => ctx.api().post('/admin/auth/login').send(body);

  describe('POST /admin/auth/login', () => {
    it('성공 200: 토큰·expiresIn 28800·username, JWT는 HS256 aud=admin sub=username 8시간', async () => {
      const res = await login({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }).expect(200);
      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 28800,
        username: ADMIN_USERNAME,
      });
      const [header, payload] = (res.body.accessToken as string)
        .split('.')
        .slice(0, 2)
        .map((p) => JSON.parse(Buffer.from(p, 'base64url').toString()));
      expect(header.alg).toBe('HS256');
      expect(payload).toMatchObject({ aud: 'admin', sub: ADMIN_USERNAME });
      expect(payload.exp - payload.iat).toBe(28800);
    });

    it('비밀번호가 틀리면 401', async () => {
      const res = await login({ username: ADMIN_USERNAME, password: 'wrong-password' }).expect(401);
      expect(res.body.message).toBe(WRONG_MESSAGE);
    });

    it('아이디가 틀려도 같은 401·같은 메시지', async () => {
      const a = await login({ username: ADMIN_USERNAME, password: 'wrong-password' }).expect(401);
      const b = await login({ username: 'someone-else', password: ADMIN_PASSWORD }).expect(401);
      expect(b.body).toEqual(a.body);
      expect(b.body.message).toBe(WRONG_MESSAGE);
    });

    it('본문 검증: 빠진 필드·너무 긴 값·모르는 필드는 400', async () => {
      await login({ username: ADMIN_USERNAME }).expect(400);
      await login({ username: 'a'.repeat(65), password: 'x' }).expect(400);
      await login({ username: 'a', password: 'x'.repeat(257) }).expect(400);
      await login({ username: 'a', password: 'x', extra: 1 }).expect(400);
    });

    it('동시에 보낸 실패 요청도 IP당 5회까지만 검증한다 (해시 검증 중 한도 우회 방지)', async () => {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          login({ username: ADMIN_USERNAME, password: `parallel-wrong-${i}` }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 401)).toHaveLength(5);
      expect(statuses.filter((s) => s === 429)).toHaveLength(7);
    });

    it('동시에 보낸 성공 요청은 실패로 남지 않는다', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          login({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }),
        ),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      for (let i = 0; i < 4; i++) {
        await login({ username: ADMIN_USERNAME, password: `wrong-${i}` }).expect(401);
      }
      await login({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }).expect(200);
    });

    it('IP당 실패 5회 뒤에는 올바른 비밀번호도 429', async () => {
      for (let i = 0; i < 5; i++) {
        await login({ username: ADMIN_USERNAME, password: `wrong-${i}` }).expect(401);
      }
      const res = await login({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }).expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });

    it('성공 로그인은 실패 횟수에 들어가지 않는다', async () => {
      for (let i = 0; i < 4; i++) {
        await login({ username: ADMIN_USERNAME, password: `wrong-${i}` }).expect(401);
      }
      for (let i = 0; i < 3; i++) {
        await login({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }).expect(200);
      }
    });

    it('전체 실패 50회 뒤에는 어떤 IP도 429', async () => {
      // 실패 기록을 직접 채운다 (argon2를 50번 돌리지 않기 위해)
      for (let i = 0; i < 50; i++) {
        ctx.limiter.record('admin-login-fail:global', { limit: 50, windowMs: 600_000 });
      }
      await login({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD }).expect(429);
    });

    it('응답에 비밀번호가 실리지 않는다', async () => {
      const res = await login({ username: ADMIN_USERNAME, password: 'leak-check-9999' });
      expect(JSON.stringify(res.body)).not.toContain('leak-check-9999');
    });
  });

  describe('GET /admin/auth/me', () => {
    it('토큰이 맞으면 { username }', async () => {
      const auth = await adminLogin(ctx.api);
      await ctx.api().get('/admin/auth/me').set('Authorization', auth).expect(200, {
        username: ADMIN_USERNAME,
      });
    });

    it('Authorization 헤더가 없으면 404', async () => {
      const res = await ctx.api().get('/admin/auth/me').expect(404);
      expect(res.body.message).toBe('Cannot GET /admin/auth/me');
    });

    it('엉터리·형식이 틀린 토큰은 401', async () => {
      await ctx.api().get('/admin/auth/me').set('Authorization', 'Bearer abc.def.ghi').expect(401);
      await ctx.api().get('/admin/auth/me').set('Authorization', 'Basic abc').expect(401);
    });

    it('만료된 토큰은 401', async () => {
      const token = jwt.sign(
        {},
        {
          secret: process.env.ADMIN_JWT_SECRET,
          audience: 'admin',
          subject: ADMIN_USERNAME,
          expiresIn: -10,
        },
      );
      await ctx.api().get('/admin/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
    });

    it('서명 키가 다르거나 aud가 admin이 아니거나 다른 아이디거나 alg none이면 401', async () => {
      const base = { subject: ADMIN_USERNAME, expiresIn: 600 };
      const secret = process.env.ADMIN_JWT_SECRET;
      const tokens = [
        jwt.sign({}, { ...base, secret: 'x'.repeat(40), audience: 'admin' }),
        jwt.sign({}, { ...base, secret, audience: 'student' }),
        jwt.sign({}, { ...base, secret }),
        jwt.sign({}, { secret, audience: 'admin', subject: 'other', expiresIn: 600 }),
        `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
          JSON.stringify({ sub: ADMIN_USERNAME, aud: 'admin' }),
        ).toString('base64url')}.`,
      ];
      for (const t of tokens) {
        await ctx.api().get('/admin/auth/me').set('Authorization', `Bearer ${t}`).expect(401);
      }
    });

    it('학생 access 토큰은 401', async () => {
      const student = await registerAndLogin(ctx, 'admin-auth-student@example.com');
      await ctx
        .api()
        .get('/admin/auth/me')
        .set('Authorization', `Bearer ${student.accessToken}`)
        .expect(401);
      await ctx
        .api()
        .get('/admin/notices')
        .set('Authorization', `Bearer ${student.accessToken}`)
        .expect(401);
    });

    it('관리자 토큰으로 학생 API는 열리지 않는다', async () => {
      const auth = await adminLogin(ctx.api);
      await ctx.api().get('/me/profile').set('Authorization', auth).expect(401);
    });
  });

  describe('다른 /admin/* 라우트', () => {
    it('헤더 없으면 404, 잘못된 토큰이면 401, 맞으면 통과', async () => {
      await ctx.api().get('/admin/notices').expect(404);
      await ctx.api().get('/admin/notices').set('Authorization', 'Bearer nope').expect(401);
      await ctx
        .api()
        .get('/admin/notices')
        .set('Authorization', await adminLogin(ctx.api))
        .expect(200);
    });

    it('옛 x-admin-token 헤더는 더 이상 쓰이지 않는다', async () => {
      await ctx.api().get('/admin/notices').set('x-admin-token', 'e2e-admin-token').expect(404);
    });
  });

  describe('관리자 env가 없으면', () => {
    // ConfigModule 검증은 import 시 한 번만 돌므로, 설정이 비었을 때와 같게 credentials()를 비운다.
    // (env 비었을 때 undefined를 돌려주는 로직 자체는 env.validation.spec.ts가 검사)
    let off: TestContext;
    beforeAll(async () => {
      off = await createTestApp();
      vi.spyOn(off.app.get(AdminAuthService), 'credentials').mockReturnValue(undefined);
    });
    afterAll(async () => {
      vi.restoreAllMocks();
      await off.app.close();
    });

    it('로그인 포함 /admin/* 전체가 404', async () => {
      const res = await off
        .api()
        .post('/admin/auth/login')
        .send({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD })
        .expect(404);
      expect(res.body.message).toBe('Cannot POST /admin/auth/login');
      await off.api().post('/admin/auth/login').send({}).expect(404);
      await off.api().get('/admin/auth/me').expect(404);
      await off.api().get('/admin/notices').expect(404);
      await off.api().get('/admin/notices').set('Authorization', 'Bearer anything').expect(404);
    });
  });
});
