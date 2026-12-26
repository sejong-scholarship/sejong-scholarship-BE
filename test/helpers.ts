import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CLOCK } from '../src/common/clock.js';
import { IpRateLimit } from '../src/common/ip-rate-limit.js';
import { PublishedNoticesCache } from '../src/published/published-notices.cache.js';
import { RateLimiter } from '../src/auth/rate-limiter.js';
import { MAIL_SENDER, type MailSender } from '../src/mail/mail-sender.js';
import {
  PORTAL_AUTHENTICATOR,
  PortalAuthError,
  type PortalAuthenticator,
  type PortalProfile,
} from '../src/student-verification/portal-authenticator.js';
import { PortalGuard } from '../src/student-verification/portal-guard.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/setup-app.js';

export interface SentMail {
  to: string;
  link: string;
  token: string;
}

// 포털 가짜. 실제 포털에는 절대 요청하지 않는다. 호출 인자를 calls에 모은다.
export class FakePortal implements PortalAuthenticator {
  calls: Array<{ studentId: string; password: string }> = [];
  // studentId를 생략하면 입력받은 학번을 그대로 돌려준다 (포털이 같은 학번을 돌려주는 정상 경우)
  result:
    | (Omit<PortalProfile, 'studentId'> & { studentId?: string })
    | PortalAuthError
    | Error = {
    major: '컴퓨터공학과',
    grade: '3학년',
    status: '재학',
  };

  authenticate(studentId: string, password: string): Promise<PortalProfile> {
    this.calls.push({ studentId, password });
    return this.result instanceof Error
      ? Promise.reject(this.result)
      : Promise.resolve({ studentId, ...this.result });
  }

  reset(): void {
    this.calls = [];
    this.result = { major: '컴퓨터공학과', grade: '3학년', status: '재학' };
  }
}

export interface TestContext {
  portal: FakePortal;
  app: INestApplication<App>;
  prisma: PrismaService;
  limiter: RateLimiter;
  ipLimit: IpRateLimit;
  /** 테스트가 DB를 직접 바꾼 뒤에는 invalidate (관리자 API를 거치지 않으므로) */
  published: PublishedNoticesCache;
  guard: PortalGuard;
  mails: SentMail[];
  /** 시계를 앞으로 돌린다 (ms). 앱 전체가 쓰는 CLOCK이 이 값만큼 앞선다. */
  clock: { offsetMs: number };
  /** 메일 발송 mock이 걸리는 시간 (ms) */
  mailDelay: { ms: number; fail: boolean };
  api: () => ReturnType<typeof request>;
}

// 테스트 DB에서만 돈다. 메일은 보내지 않고 mails 배열에 모은다.
export async function createTestApp(): Promise<TestContext> {
  expect(process.env.DATABASE_URL).toMatch(/_test\b/);
  const mails: SentMail[] = [];
  const clock = { offsetMs: 0 };
  const mailDelay = { ms: 0, fail: false };
  const portal = new FakePortal();
  const capture: MailSender = {
    async sendVerification(to, link) {
      mails.push({
        to,
        link,
        token: new URL(link).searchParams.get('token') as string,
      });
      if (mailDelay.ms > 0)
        await new Promise((r) => setTimeout(r, mailDelay.ms));
      if (mailDelay.fail) throw new Error('smtp down');
    },
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAIL_SENDER)
    .useValue(capture)
    .overrideProvider(PORTAL_AUTHENTICATOR)
    .useValue(portal)
    .overrideProvider(CLOCK)
    .useValue({ now: () => new Date(Date.now() + clock.offsetMs) })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return {
    portal,
    app,
    prisma: app.get(PrismaService),
    limiter: app.get(RateLimiter),
    ipLimit: app.get(IpRateLimit),
    published: app.get(PublishedNoticesCache, { strict: false }),
    guard: app.get(PortalGuard),
    mails,
    clock,
    mailDelay,
    api: () => request(app.getHttpServer()),
  };
}

export const PASSWORD = 'correct-horse-battery';

// 가입 → 메일 인증 → 로그인까지 해서 access 토큰과 refresh 쿠키를 돌려준다.
export async function registerAndLogin(
  ctx: TestContext,
  email: string,
  password = PASSWORD,
  // 기본은 재학생 인증까지 마친 계정 (프로필·판정 테스트용). 인증 전 계정은 false.
  verified = true,
): Promise<{ accessToken: string; cookie: string; userId: string }> {
  await ctx.api().post('/auth/signup').send({ email, password }).expect(202);
  const mail = [...ctx.mails]
    .reverse()
    .find((m) => m.to === email.toLowerCase());
  if (!mail) throw new Error('인증 메일이 없다');
  await ctx
    .api()
    .post('/auth/verify-email')
    .send({ token: mail.token, password })
    .expect(204);
  const res = await ctx
    .api()
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  const cookie = refreshCookieOf(res.headers['set-cookie']);
  const user = await ctx.prisma.user.findUniqueOrThrow({
    where: { email: email.toLowerCase() },
  });
  if (verified) await markStudentVerified(ctx, user.id);
  return {
    accessToken: res.body.accessToken as string,
    cookie,
    userId: user.id,
  };
}

export async function markStudentVerified(
  ctx: TestContext,
  userId: string,
): Promise<void> {
  await ctx.prisma.user.update({
    where: { id: userId },
    data: {
      studentVerifiedAt: new Date(),
      studentVerificationMethod: 'sju_email',
      sjuEmail: `verified-${userId}@sju.ac.kr`,
    },
  });
}

// set-cookie 헤더에서 `sjs_refresh=...` 부분만 (요청 Cookie 헤더용)
export function refreshCookieOf(
  setCookie: string[] | string | undefined,
): string {
  const list = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  const found = list.find((c) => c.startsWith('sjs_refresh='));
  if (!found) throw new Error('refresh 쿠키가 없다');
  return found.split(';')[0];
}

export async function cleanUsers(ctx: TestContext): Promise<void> {
  await ctx.prisma.user.deleteMany();
  ctx.mails.length = 0;
  ctx.clock.offsetMs = 0;
  ctx.mailDelay.ms = 0;
  ctx.mailDelay.fail = false;
  ctx.limiter.reset();
  ctx.ipLimit.reset();
  ctx.published.invalidate();
  ctx.guard.reset();
  ctx.portal.reset();
}

export const ADMIN_USERNAME = 'e2e-admin';
export const ADMIN_PASSWORD = 'e2e-admin-password-1234';

// 관리자 로그인 → Authorization 헤더 값
export async function adminLogin(
  api: () => ReturnType<typeof request>,
): Promise<string> {
  const res = await api()
    .post('/admin/auth/login')
    .send({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD })
    .expect(200);
  return `Bearer ${res.body.accessToken as string}`;
}
