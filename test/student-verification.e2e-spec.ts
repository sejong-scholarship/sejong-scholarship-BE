import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { PortalAuthError } from '../src/student-verification/portal-authenticator.js';
import {
  PASSWORD,
  type TestContext,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

const PEPPER = 'e2e-student-id-pepper-e2e-student-id-pepper';
const SID = '21000001';
const PORTAL_PW = 'PortalPw-ZZ-9f3k2'; // gitleaks:allow 가짜 비밀번호
const hashOf = (sid: string) =>
  createHmac('sha256', PEPPER).update(sid).digest('hex');

describe('재학생 인증 (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => cleanUsers(ctx));
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await (ctx.app as INestApplication).close();
  });

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  const unverified = (email: string) =>
    registerAndLogin(ctx, email, PASSWORD, false);
  const portal = (
    token: string,
    body: object = { studentId: SID, password: PORTAL_PW },
  ) =>
    ctx
      .api()
      .post('/me/student-verification/portal')
      .set(bearer(token))
      .send(body);

  describe('가입·가드', () => {
    it('일반 메일(gmail)로 가입·인증·로그인하고 /me의 studentVerification은 null', async () => {
      const { accessToken } = await unverified('someone@gmail.com');
      const res = await ctx
        .api()
        .get('/me')
        .set(bearer(accessToken))
        .expect(200);
      expect(res.body.studentVerification).toBeNull();
    });

    it('인증 전에는 ME-3·JDG-1·JDG-2가 403 STUDENT_NOT_VERIFIED, 조회 계열은 열려 있다', async () => {
      const { accessToken } = await unverified('someone@gmail.com');
      const put = await ctx
        .api()
        .put('/me/profile')
        .set(bearer(accessToken))
        .send({})
        .expect(403);
      expect(put.body.code).toBe('STUDENT_NOT_VERIFIED');
      const l = await ctx
        .api()
        .get('/me/judgments')
        .set(bearer(accessToken))
        .expect(403);
      expect(l.body.code).toBe('STUDENT_NOT_VERIFIED');
      const g = await ctx
        .api()
        .get('/me/judgments/00000000-0000-4000-8000-000000000000')
        .set(bearer(accessToken))
        .expect(403);
      expect(g.body.code).toBe('STUDENT_NOT_VERIFIED');
      // GET /me · GET /me/profile(404)은 가드 대상이 아니다
      await ctx.api().get('/me').set(bearer(accessToken)).expect(200);
      await ctx.api().get('/me/profile').set(bearer(accessToken)).expect(404);
    });

    it('인증 후에는 막히지 않는다 (판정은 프로필 없음 404)', async () => {
      const { accessToken } = await registerAndLogin(ctx, 'a@gmail.com');
      const res = await ctx
        .api()
        .get('/me/judgments')
        .set(bearer(accessToken))
        .expect(404);
      expect(res.body.code).toBe('PROFILE_NOT_FOUND');
    });

    it('토큰 없이는 401', async () => {
      await ctx
        .api()
        .post('/me/student-verification/portal')
        .send({})
        .expect(401);
      await ctx
        .api()
        .post('/me/student-verification/email')
        .send({})
        .expect(401);
      await ctx
        .api()
        .post('/me/student-verification/email/confirm')
        .send({})
        .expect(401);
    });
  });

  describe('STU-1 포털 인증', () => {
    it('성공: 인증 처리 + prefill, 학번은 HMAC 해시로만 저장', async () => {
      const { accessToken, userId } = await unverified('a@gmail.com');
      const res = await portal(accessToken).expect(200);
      expect(res.body).toEqual({
        method: 'portal',
        verifiedAt: expect.any(String),
        prefill: {
          departments: ['computer_science'],
          gradeLevel: 3,
          enrollmentStatus: 'enrolled',
        },
      });
      expect(ctx.portal.calls).toEqual([
        { studentId: SID, password: PORTAL_PW },
      ]);
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(user.studentVerificationMethod).toBe('portal');
      expect(user.studentVerifiedAt).toBeInstanceOf(Date);
      expect(user.studentIdHash).toBe(hashOf(SID));
      expect(JSON.stringify(user)).not.toContain(SID);
      expect(JSON.stringify(user)).not.toContain(PORTAL_PW);
      const me = await ctx
        .api()
        .get('/me')
        .set(bearer(accessToken))
        .expect(200);
      expect(me.body.studentVerification).toEqual({
        method: 'portal',
        verifiedAt: res.body.verifiedAt,
      });
      // 이제 프로필 저장이 막히지 않는다 (본문 검증 단계까지 간다)
      const put = await ctx
        .api()
        .put('/me/profile')
        .set(bearer(accessToken))
        .send({})
        .expect(400);
      expect(put.body.code).toBe('VALIDATION_FAILED');
    });

    it('휴학이면 on_leave, 학과를 못 찾으면 빈 배열, 학년을 못 읽으면 생략', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = { major: '없는학과', grade: '', status: '휴학' };
      const res = await portal(accessToken).expect(200);
      expect(res.body.prefill).toEqual({
        departments: [],
        enrollmentStatus: 'on_leave',
      });
    });

    it('같은 계정이 다시 인증해도(같은 학번) 성공', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      await portal(accessToken).expect(200);
      await portal(accessToken).expect(200);
    });

    it('다른 계정이 이미 인증한 학번이면 409 STUDENT_ID_IN_USE', async () => {
      const a = await unverified('a@gmail.com');
      const b = await unverified('b@gmail.com');
      await portal(a.accessToken).expect(200);
      const res = await portal(b.accessToken).expect(409);
      expect(res.body.code).toBe('STUDENT_ID_IN_USE');
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: b.userId },
      });
      expect(user.studentVerifiedAt).toBeNull();
    });

    it('졸업 → 403 NOT_ENROLLED, 인증되지 않는다', async () => {
      const { accessToken, userId } = await unverified('a@gmail.com');
      ctx.portal.result = {
        major: '컴퓨터공학과',
        grade: '4학년',
        status: '졸업',
      };
      const res = await portal(accessToken).expect(403);
      expect(res.body.code).toBe('NOT_ENROLLED');
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(user.studentVerifiedAt).toBeNull();
      expect(user.studentIdHash).toBeNull();
    });

    it('포털 로그인 실패 → 400 PORTAL_AUTH_FAILED, 장애 → 503 PORTAL_UNAVAILABLE', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = new PortalAuthError('auth_failed');
      const bad = await portal(accessToken).expect(400);
      expect(bad.body.code).toBe('PORTAL_AUTH_FAILED');
      ctx.portal.result = new PortalAuthError(
        'unavailable',
        'CONNECTION_FAILED',
      );
      const down = await portal(accessToken).expect(503);
      expect(down.body.code).toBe('PORTAL_UNAVAILABLE');
    });

    it.each([
      [{ studentId: 'abc', password: 'x' }],
      [{ studentId: SID }],
      [{ studentId: SID, password: '' }],
      [{ studentId: SID, password: 'x', extra: 1 }],
    ])(
      '잘못된 본문 %j → 400 VALIDATION_FAILED, 포털은 부르지 않는다',
      async (body) => {
        const { accessToken } = await unverified('a@gmail.com');
        const res = await portal(accessToken, body).expect(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(ctx.portal.calls).toHaveLength(0);
      },
    );

    it('학번당 10분 3회 제한: 실패도 차감, 4번째는 429이고 포털을 부르지 않는다', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = new PortalAuthError('auth_failed');
      for (let i = 0; i < 3; i++) await portal(accessToken).expect(400);
      const res = await portal(accessToken).expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
      expect(ctx.portal.calls).toHaveLength(3);
    });

    it('사용자당 10분 5회 제한 (학번을 바꿔도)', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = new PortalAuthError('auth_failed');
      for (let i = 0; i < 5; i++) {
        await portal(accessToken, {
          studentId: `2100000${i}`,
          password: PORTAL_PW,
        }).expect(400);
      }
      await portal(accessToken, {
        studentId: '21000009',
        password: PORTAL_PW,
      }).expect(429);
      expect(ctx.portal.calls).toHaveLength(5);
    });

    it('IP당 10분 20회 제한 (사용자·학번을 바꿔도)', async () => {
      ctx.portal.result = new PortalAuthError('auth_failed');
      let n = 0;
      for (let u = 0; u < 5; u++) {
        const { accessToken } = await unverified(`u${u}@gmail.com`);
        for (let i = 0; i < 4 && n < 20; i++, n++) {
          await portal(accessToken, {
            studentId: String(30000000 + n),
            password: PORTAL_PW,
          }).expect(400);
        }
      }
      const { accessToken } = await unverified('last@gmail.com');
      await portal(accessToken, {
        studentId: '39999999',
        password: PORTAL_PW,
      }).expect(429);
      expect(ctx.portal.calls).toHaveLength(20);
    });

    it('ACCOUNT_LOCKED → 403 PORTAL_ACCOUNT_LOCKED, 같은 학번은 24시간 포털을 부르지 않고 막는다', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = new PortalAuthError('account_locked', 'ACCOUNT_LOCKED');
      const res = await portal(accessToken).expect(403);
      expect(res.body.code).toBe('PORTAL_ACCOUNT_LOCKED');
      expect(res.body.message).toContain('비밀번호를 재설정');
      ctx.portal.calls.length = 0;
      await portal(accessToken).expect(403);
      expect(ctx.portal.calls).toHaveLength(0);
      ctx.clock.offsetMs = 24 * 3_600_000 + 1000;
      await portal(accessToken).expect(403);
      expect(ctx.portal.calls).toHaveLength(1);
    });

    it('학번당 실패 24시간 5회: 10분 제한과 별개로 6번째는 429', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = new PortalAuthError('auth_failed');
      for (let i = 0; i < 5; i++) {
        await portal(accessToken).expect(400);
        ctx.clock.offsetMs += 11 * 60_000;
      }
      await portal(accessToken).expect(429);
      expect(ctx.portal.calls).toHaveLength(5);
    });

    it('연속 포털 장애 5회 → STU-1이 5분 동안 즉시 503 (포털을 부르지 않는다)', async () => {
      ctx.portal.result = new PortalAuthError('unavailable', 'CONNECTION_FAILED');
      for (let i = 0; i < 5; i++) {
        const { accessToken } = await unverified(`d${i}@gmail.com`);
        await portal(accessToken, {
          studentId: `2200000${i}`,
          password: PORTAL_PW,
        }).expect(503);
      }
      expect(ctx.portal.calls).toHaveLength(5);
      const { accessToken } = await unverified('e@gmail.com');
      const res = await portal(accessToken, {
        studentId: '22000009',
        password: PORTAL_PW,
      }).expect(503);
      expect(res.body.code).toBe('PORTAL_UNAVAILABLE');
      expect(ctx.portal.calls).toHaveLength(5);
    });

    it('포털이 다른 학번을 돌려주면 400 PORTAL_AUTH_FAILED, 인증·저장되지 않는다', async () => {
      const { accessToken, userId } = await unverified('a@gmail.com');
      ctx.portal.result = {
        studentId: '29999999',
        major: '컴퓨터공학과',
        grade: '3학년',
        status: '재학',
      };
      const res = await portal(accessToken).expect(400);
      expect(res.body.code).toBe('PORTAL_AUTH_FAILED');
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.studentIdHash).toBeNull();
      expect(user.studentVerifiedAt).toBeNull();
    });

    it('해시는 포털이 돌려준 학번(정규화)으로 만든다', async () => {
      const { accessToken, userId } = await unverified('a@gmail.com');
      ctx.portal.result = {
        studentId: ` ${SID} `,
        major: '컴퓨터공학과',
        grade: '3학년',
        status: '재학',
      };
      await portal(accessToken).expect(200);
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.studentIdHash).toBe(hashOf(SID));
    });

    it('인증 처리 중 탈퇴한 계정에는 쓰지 않는다 (401)', async () => {
      const { accessToken, userId } = await unverified('a@gmail.com');
      ctx.portal.result = { major: '컴퓨터공학과', grade: '3학년', status: '재학' };
      const orig = ctx.portal.authenticate.bind(ctx.portal);
      ctx.portal.authenticate = async (sid, pw) => {
        await ctx.prisma.user.update({
          where: { id: userId },
          data: { deletedAt: new Date() },
        });
        return orig(sid, pw);
      };
      try {
        await portal(accessToken).expect(401);
      } finally {
        ctx.portal.authenticate = orig;
      }
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.studentVerifiedAt).toBeNull();
      expect(user.studentIdHash).toBeNull();
    });

    it('시간 경과 후에는 제한이 풀린다', async () => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.portal.result = new PortalAuthError('auth_failed');
      for (let i = 0; i < 3; i++) await portal(accessToken).expect(400);
      await portal(accessToken).expect(429);
      ctx.clock.offsetMs = 11 * 60_000;
      await portal(accessToken).expect(400);
    });
  });

  describe('STU-1 비활성', () => {
    it('PORTAL_AUTH_ENABLED=false면 503 PORTAL_UNAVAILABLE, 포털을 부르지 않는다', async () => {
      const config = ctx.app.get(ConfigService);
      const real = config.get.bind(config) as (
        key: string,
        ...rest: unknown[]
      ) => unknown;
      const spy = vi
        .spyOn(config, 'get')
        .mockImplementation(((key: string, ...rest: unknown[]) =>
          key === 'PORTAL_AUTH_ENABLED' ? false : real(key, ...rest)) as never);
      try {
        const { accessToken } = await unverified('a@gmail.com');
        const res = await portal(accessToken).expect(503);
        expect(res.body.code).toBe('PORTAL_UNAVAILABLE');
        expect(ctx.portal.calls).toHaveLength(0);
        // 비활성이어도 학교 메일 인증은 된다
        ctx.mails.length = 0;
        await ctx
          .api()
          .post('/me/student-verification/email')
          .set(bearer(accessToken))
          .send({ sjuEmail: 'a@sju.ac.kr' })
          .expect(202);
        expect(ctx.mails).toHaveLength(1);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('STU-2·3 학교 메일 인증', () => {
    const request = (token: string, sjuEmail: string) =>
      ctx
        .api()
        .post('/me/student-verification/email')
        .set(bearer(token))
        .send({ sjuEmail });
    const confirm = (token: string, t: string) =>
      ctx
        .api()
        .post('/me/student-verification/email/confirm')
        .set(bearer(token))
        .send({ token: t });

    it('요청 → 메일의 링크 → 확인 → 인증, sju_email 저장', async () => {
      const { accessToken, userId } = await unverified('a@gmail.com');
      ctx.mails.length = 0;
      const res = await request(accessToken, 'Me@SJU.ac.kr').expect(202);
      expect(res.body).toEqual({ message: expect.any(String), verificationRequired: true });
      expect(ctx.mails).toHaveLength(1);
      expect(ctx.mails[0].to).toBe('me@sju.ac.kr');
      expect(ctx.mails[0].link).toMatch(
        /^http:\/\/localhost:5173\/verify-student-email\?token=/,
      );
      await confirm(accessToken, ctx.mails[0].token).expect(204);
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: userId },
      });
      expect(user.sjuEmail).toBe('me@sju.ac.kr');
      expect(user.studentVerificationMethod).toBe('sju_email');
      const me = await ctx
        .api()
        .get('/me')
        .set(bearer(accessToken))
        .expect(200);
      expect(me.body.studentVerification.method).toBe('sju_email');
      // 토큰은 1회용
      const again = await confirm(accessToken, ctx.mails[0].token).expect(400);
      expect(again.body.code).toBe('TOKEN_INVALID');
    });

    it.each([
      'a@gmail.com',
      'a@evil.sju.ac.kr',
      'a@sju.ac.kr.evil.com',
      'a@xsju.ac.kr',
    ])('@sju.ac.kr가 아니면 400 VALIDATION_FAILED: %s', async (addr) => {
      const { accessToken } = await unverified('a@gmail.com');
      ctx.mails.length = 0;
      const res = await request(accessToken, addr).expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(ctx.mails).toHaveLength(0);
    });

    it('다른 계정이 이미 쓰는 주소여도 202 (메일은 보내지 않고, 확인 단계에서 막힌다)', async () => {
      const a = await unverified('a@gmail.com');
      const b = await unverified('b@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'x@sju.ac.kr').expect(202);
      await confirm(a.accessToken, ctx.mails[0].token).expect(204);
      ctx.limiter.reset();
      ctx.mails.length = 0;
      const res = await request(b.accessToken, 'x@sju.ac.kr').expect(202);
      expect(res.body).toEqual({ message: expect.any(String), verificationRequired: true });
      await new Promise((r) => setTimeout(r, 50));
      expect(ctx.mails).toHaveLength(0);
    });

    it('요청 시점엔 비어 있던 주소를 그 사이 다른 계정이 인증했다면 확인에서 409 SJU_EMAIL_IN_USE', async () => {
      const a = await unverified('a@gmail.com');
      const b = await unverified('b@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'x@sju.ac.kr').expect(202);
      await request(b.accessToken, 'x@sju.ac.kr')
        .expect(202)
        .catch(() => undefined);
      ctx.limiter.reset();
      await request(b.accessToken, 'x@sju.ac.kr').expect(202);
      const mailA = ctx.mails.find((m) => m.to === 'x@sju.ac.kr');
      const mailB = [...ctx.mails]
        .reverse()
        .find((m) => m.to === 'x@sju.ac.kr');
      expect(mailA && mailB).toBeTruthy();
      await confirm(a.accessToken, (mailA as { token: string }).token).expect(
        204,
      );
      const res = await confirm(
        b.accessToken,
        (mailB as { token: string }).token,
      ).expect(409);
      expect(res.body.code).toBe('SJU_EMAIL_IN_USE');
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: b.userId },
      });
      expect(user.studentVerifiedAt).toBeNull();
    });

    it('sju_email 별칭(+태그·대소문자)은 같은 사서함으로 본다: 저장은 정규화 값, 메일은 입력 주소로', async () => {
      const a = await unverified('a@gmail.com');
      const b = await unverified('b@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'Me+one@sju.ac.kr').expect(202);
      expect(ctx.mails[0].to).toBe('me+one@sju.ac.kr');
      await confirm(a.accessToken, ctx.mails[0].token).expect(204);
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: a.userId },
      });
      expect(user.sjuEmail).toBe('me@sju.ac.kr');
      ctx.limiter.reset();
      ctx.mails.length = 0;
      await request(b.accessToken, 'me+two@sju.ac.kr').expect(202);
      await new Promise((r) => setTimeout(r, 50));
      expect(ctx.mails).toHaveLength(0); // 이미 쓰는 사서함: 메일을 보내지 않는다
    });

    it('로컬 파트가 비는 별칭은 400', async () => {
      const a = await unverified('a@gmail.com');
      await request(a.accessToken, '+x@sju.ac.kr').expect(400);
    });

    it('확인 단계에서도 탈퇴한 계정에는 쓰지 않는다', async () => {
      const a = await unverified('a@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'gone@sju.ac.kr').expect(202);
      await ctx.prisma.user.update({
        where: { id: a.userId },
        data: { deletedAt: new Date() },
      });
      await confirm(a.accessToken, ctx.mails[0].token).expect(401);
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: a.userId } });
      expect(user.sjuEmail).toBeNull();
    });

    it('남의 토큰·가입 토큰·없는 토큰·만료 토큰은 400 TOKEN_INVALID', async () => {
      const a = await unverified('a@gmail.com');
      const b = await unverified('b@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'x@sju.ac.kr').expect(202);
      const token = ctx.mails[0].token;
      for (const t of [token, 'nope']) {
        const res = await confirm(b.accessToken, t).expect(400);
        expect(res.body.code).toBe('TOKEN_INVALID');
      }
      // 가입용 토큰은 STU-3에서, 학교 메일 토큰은 AUTH-2에서 쓸 수 없다
      const atSignup = await ctx
        .api()
        .post('/auth/verify-email')
        .send({ token, password: PASSWORD })
        .expect(400);
      expect(atSignup.body.code).toBe('TOKEN_INVALID');
      await ctx
        .api()
        .post('/auth/signup')
        .send({ email: 'c@gmail.com', password: PASSWORD });
      const signupToken = [...ctx.mails]
        .reverse()
        .find((m) => m.to === 'c@gmail.com')?.token as string;
      const bad = await confirm(a.accessToken, signupToken).expect(400);
      expect(bad.body.code).toBe('TOKEN_INVALID');
    });

    it('24시간이 지난 토큰은 400', async () => {
      const a = await unverified('a@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'x@sju.ac.kr').expect(202);
      ctx.clock.offsetMs = 25 * 3_600_000;
      // 시간을 건너뛰면 access JWT(실시간 검증)는 그대로이므로 계속 쓸 수 있다
      const res = await confirm(a.accessToken, ctx.mails[0].token).expect(400);
      expect(res.body.code).toBe('TOKEN_INVALID');
    });

    it('새 요청이 오면 이전 학교 메일 링크는 무효', async () => {
      const a = await unverified('a@gmail.com');
      ctx.mails.length = 0;
      await request(a.accessToken, 'x@sju.ac.kr').expect(202);
      ctx.clock.offsetMs = 2 * 60_000;
      await request(a.accessToken, 'y@sju.ac.kr').expect(202);
      await confirm(a.accessToken, ctx.mails[0].token).expect(400);
      await confirm(a.accessToken, ctx.mails[1].token).expect(204);
    });

    it('요청 제한: 사용자당 1분 1회', async () => {
      const a = await unverified('a@gmail.com');
      await request(a.accessToken, 'x@sju.ac.kr').expect(202);
      const res = await request(a.accessToken, 'y@sju.ac.kr').expect(429);
      expect(res.body.code).toBe('RATE_LIMITED');
    });

    it('가입 메일 재발송은 학교 메일 링크를 만들지 않는다 (purpose 분리)', async () => {
      await ctx
        .api()
        .post('/auth/signup')
        .send({ email: 'p@gmail.com', password: PASSWORD });
      const rows = await ctx.prisma.emailVerification.findMany();
      expect(
        rows.every((r) => r.purpose === 'signup' && r.targetEmail === null),
      ).toBe(true);
    });
  });

  describe('탈퇴', () => {
    it('탈퇴하면 학번 해시·학교 메일이 지워져 같은 학번으로 다시 인증할 수 있다', async () => {
      const a = await unverified('a@gmail.com');
      await portal(a.accessToken).expect(200);
      await ctx
        .api()
        .delete('/me')
        .set(bearer(a.accessToken))
        .send({ password: PASSWORD })
        .expect(204);
      const user = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: a.userId },
      });
      expect(user.studentIdHash).toBeNull();
      expect(user.sjuEmail).toBeNull();
      expect(user.studentVerifiedAt).toBeNull();
      const b = await unverified('b@gmail.com');
      await portal(b.accessToken).expect(200);
    });
  });

  describe('@sju.ac.kr 가입 자동 재학생 인증', () => {
    it('가입 메일 인증이 sju 주소면 sju_email 방식으로 바로 인증된다 (정규화 저장)', async () => {
      const { userId } = await registerAndLogin(ctx, 'Auto+x@sju.ac.kr', PASSWORD, false);
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.studentVerificationMethod).toBe('sju_email');
      expect(user.sjuEmail).toBe('auto@sju.ac.kr');
      expect(user.studentVerifiedAt).not.toBeNull();
    });

    it('gmail 가입은 자동 인증되지 않는다', async () => {
      const { userId } = await unverified('plain@gmail.com');
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.studentVerifiedAt).toBeNull();
    });

    it('이미 다른 계정이 그 sju_email로 인증했다면 자동 인증만 건너뛰고 가입 인증은 성공', async () => {
      await registerAndLogin(ctx, 'dup@sju.ac.kr', PASSWORD, false);
      const { userId } = await registerAndLogin(ctx, 'dup+2@sju.ac.kr', PASSWORD, false);
      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.emailVerifiedAt).not.toBeNull();
      expect(user.studentVerifiedAt).toBeNull();
      expect(user.sjuEmail).toBeNull();
    });
  });
});
