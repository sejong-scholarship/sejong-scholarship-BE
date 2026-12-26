import type { Prisma } from '@prisma/client';
import { hashToken } from '../src/auth/tokens.js';
import { IP_RATE_LIMIT } from '../src/common/ip-rate-limit.js';
import {
  type TestContext,
  PASSWORD,
  adminLogin,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

const EMAIL = 'student@sju.ac.kr';
const WRONG = 'wrong-password-1';

describe('보안 강화 (e2e)', () => {
  let ctx: TestContext;

  const cleanNotices = async () => {
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
  };
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await cleanUsers(ctx);
    await cleanNotices();
  });
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await cleanNotices();
    await ctx.app.close();
  });

  const signup = async (email = EMAIL, password = PASSWORD) => {
    await ctx.api().post('/auth/signup').send({ email, password }).expect(202);
    return ctx.mails[ctx.mails.length - 1].token;
  };
  const verify = (token: string, password = PASSWORD) =>
    ctx.api().post('/auth/verify-email').send({ token, password });
  const userOf = (email = EMAIL) =>
    ctx.prisma.user.findUniqueOrThrow({ where: { email } });
  const unusedTokens = () =>
    ctx.prisma.emailVerification.count({ where: { usedAt: null } });

  describe('메일 인증 AUTH-2의 비밀번호 확인', () => {
    it('틀린 비밀번호로는 열리지 않고 토큰이 남아 다시 시도할 수 있다', async () => {
      const token = await signup();
      const res = await verify(token, WRONG).expect(400);
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'PASSWORD_MISMATCH',
        message: '가입할 때 정한 비밀번호와 다릅니다',
      });
      expect((await userOf()).emailVerifiedAt).toBeNull();
      expect(await unusedTokens()).toBe(1);
      await verify(token).expect(204);
      expect((await userOf()).emailVerifiedAt).not.toBeNull();
    });

    it('password가 없으면 400 VALIDATION_FAILED', async () => {
      const token = await signup();
      const res = await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await unusedTokens()).toBe(1);
    });

    it('해시가 없는 옛 토큰은 계정의 비밀번호와 비교한다', async () => {
      const token = await signup();
      await ctx.prisma.emailVerification.update({
        where: { tokenHash: hashToken(token) },
        data: { passwordHash: null },
      });
      await verify(token, WRONG).expect(400);
      await verify(token).expect(204);
    });

    it('토큰당 10분 10회 → 429 (맞는 비밀번호도), 창이 지나면 다시', async () => {
      const token = await signup();
      for (let i = 0; i < 10; i++) await verify(token, WRONG).expect(400);
      const res = await verify(token).expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
      ctx.clock.offsetMs = 600_000;
      await verify(token).expect(204);
    });

    it('IP당 10분 50회 → 429', async () => {
      for (let i = 0; i < 50; i++) await verify(`unknown-${i}`).expect(400);
      const res = await verify('unknown-50').expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });

    it('같은 링크를 동시에 두 번 눌러도 한 번만 성공', async () => {
      const token = await signup();
      const results = await Promise.all([verify(token), verify(token)]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        204, 400,
      ]);
      expect(results.find((r) => r.status === 400)?.body.code).toBe(
        'TOKEN_INVALID',
      );
    });

    it('한 계정의 링크 두 개를 동시에 열어도 하나만 적용된다', async () => {
      for (let i = 0; i < 5; i++) {
        await cleanUsers(ctx);
        const first = await signup(EMAIL, 'first-password-1');
        ctx.limiter.reset();
        const second = await signup(EMAIL, 'second-password-1');
        const [a, b] = await Promise.all([
          verify(first, 'first-password-1'),
          verify(second, 'second-password-1'),
        ]);
        expect([a.status, b.status].sort((x, y) => x - y)).toEqual([204, 400]);
        const winner =
          a.status === 204 ? 'first-password-1' : 'second-password-1';
        await ctx
          .api()
          .post('/auth/login')
          .send({ email: EMAIL, password: winner })
          .expect(200);
        expect(await unusedTokens()).toBe(0);
      }
    });
  });

  describe('인증 메일 상한', () => {
    it('가입·학교 메일 요청을 합쳐 IP당 24시간 50회', async () => {
      const { accessToken } = await registerAndLogin(
        ctx,
        'a@gmail.com',
        PASSWORD,
        false,
      ); // 1회
      let n = 0;
      const next = async () => {
        // IP당 10분 10회 제한은 시간을 넘겨 피한다
        ctx.clock.offsetMs = Math.floor(++n / 9) * 600_000;
        return ctx
          .api()
          .post('/auth/resend-verification')
          .send({ email: `nobody${n}@sju.ac.kr` });
      };
      for (let i = 0; i < 48; i++) expect((await next()).status).toBe(202);
      const stu = (sjuEmail: string) =>
        ctx
          .api()
          .post('/me/student-verification/email')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ sjuEmail });
      await stu('x@sju.ac.kr').expect(202); // 50회
      ctx.clock.offsetMs += 600_000;
      await stu('y@sju.ac.kr').expect(429);
      const res = await next();
      expect(res.status).toBe(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });
  });

  describe('요청 제한', () => {
    // 고정 창의 시작에 맞춰 시험 도중 창이 바뀌지 않게
    const alignWindow = () => {
      ctx.clock.offsetMs = 60_000 - (Date.now() % 60_000);
    };

    it('IP당 1분 600회를 넘으면 본문 파싱·인증보다 먼저 429, /health는 제외', async () => {
      alignWindow();
      for (let i = 0; i < 5; i++) await ctx.api().get('/health').expect(200);
      for (let i = 0; i < IP_RATE_LIMIT; i += 50) {
        const batch = await Promise.all(
          Array.from({ length: 50 }, () => ctx.api().get('/nope')),
        );
        expect(batch.every((r) => r.status === 404)).toBe(true);
      }
      const res = await ctx
        .api()
        .get('/me')
        .set('Origin', 'http://localhost:5173')
        .expect(429);
      expect(res.body).toEqual({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요',
      });
      expect(res.headers['access-control-allow-origin']).toBe(
        'http://localhost:5173',
      );
      expect(res.headers['cache-control']).toBe('no-store');
      await ctx
        .api()
        .post('/auth/login')
        .set('Content-Type', 'application/json')
        .send('{broken')
        .expect(429);
      await ctx.api().get('/health').expect(200);
      ctx.clock.offsetMs += 60_000;
      await ctx.api().get('/nope').expect(404);
    });

    it('맞춤 판정은 JDG-1·2 합쳐 사용자당 1분 60회', async () => {
      const a = await registerAndLogin(ctx, EMAIL);
      const b = await registerAndLogin(ctx, 'other@sju.ac.kr');
      const get = (token: string, path = '') =>
        ctx
          .api()
          .get(`/me/judgments${path}`)
          .set('Authorization', `Bearer ${token}`);
      for (let i = 0; i < 30; i++) {
        await get(a.accessToken).expect(404); // 프로필이 없어도 센다
        await get(a.accessToken, '/x').expect(404);
      }
      expect((await get(a.accessToken).expect(429)).body.code).toBe(
        'RATE_LIMITED',
      );
      await get(a.accessToken, '/x').expect(429);
      await get(b.accessToken).expect(404);
      ctx.clock.offsetMs = 60_000;
      await get(a.accessToken).expect(404);
    });
  });

  describe('게시 공고 캐시', () => {
    let n = 0;
    async function publish(name: string) {
      n += 1;
      const notice = await ctx.prisma.notice.create({
        data: {
          source: 'manual',
          sourceId: `sec-${n}`,
          title: name,
          noticeType: 'application',
          bodyText: '본문',
          contentHash: 'h',
          status: 'published',
          postedAt: new Date(),
          fetchedAt: new Date(),
        },
      });
      const record = await ctx.prisma.scholarshipRecord.create({
        data: {
          noticeId: notice.id,
          version: 1,
          record: {
            name,
            conditions: [],
            tracks: [],
            schedule: [],
            self_checks: [],
            unparsed: [],
          } as Prisma.InputJsonObject,
          structuredBy: 'admin',
        },
      });
      await ctx.prisma.notice.update({
        where: { id: notice.id },
        data: { currentRecordId: record.id },
      });
      return notice.id;
    }
    const total = async () =>
      (await ctx.api().get('/scholarships').expect(200)).body.total as number;

    it('워커의 직접 변경은 30초 뒤, 관리자 상태 변경은 바로 SCH-1·JDG-1에 반영', async () => {
      const user = await registerAndLogin(ctx, EMAIL);
      await ctx.prisma.profile.create({
        data: {
          userId: user.userId,
          data: {
            enrollment_status: 'enrolled',
            grade_level: 3,
            departments: ['computer_science'],
            terms: [],
            receipts: [],
          },
        },
      });
      const judged = async () =>
        (
          await ctx
            .api()
            .get('/me/judgments')
            .set('Authorization', `Bearer ${user.accessToken}`)
            .expect(200)
        ).body.items.length as number;

      const first = await publish('첫째');
      expect(await total()).toBe(1);
      await publish('둘째'); // DB에 직접
      expect(await total()).toBe(1);
      expect(await judged()).toBe(1);
      ctx.clock.offsetMs = 31_000;
      expect(await total()).toBe(2);
      expect(await judged()).toBe(2);

      const admin = await adminLogin(ctx.api);
      await ctx
        .api()
        .patch(`/admin/notices/${first}/status`)
        .set('Authorization', admin)
        .send({ status: 'hidden' })
        .expect(200);
      expect(await total()).toBe(1);
      expect(await judged()).toBe(1);
    });
  });
});
