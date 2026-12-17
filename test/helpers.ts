import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CLOCK } from '../src/common/clock.js';
import { RateLimiter } from '../src/auth/rate-limiter.js';
import { MAIL_SENDER, type MailSender } from '../src/mail/mail-sender.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { configureApp } from '../src/setup-app.js';

export interface SentMail {
  to: string;
  link: string;
  token: string;
}

export interface TestContext {
  app: INestApplication<App>;
  prisma: PrismaService;
  limiter: RateLimiter;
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
  const capture: MailSender = {
    async sendVerification(to, link) {
      mails.push({
        to,
        link,
        token: new URL(link).searchParams.get('token') as string,
      });
      if (mailDelay.ms > 0) await new Promise((r) => setTimeout(r, mailDelay.ms));
      if (mailDelay.fail) throw new Error('smtp down');
    },
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAIL_SENDER)
    .useValue(capture)
    .overrideProvider(CLOCK)
    .useValue({ now: () => new Date(Date.now() + clock.offsetMs) })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return {
    app,
    prisma: app.get(PrismaService),
    limiter: app.get(RateLimiter),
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
): Promise<{ accessToken: string; cookie: string; userId: string }> {
  await ctx.api().post('/auth/signup').send({ email, password }).expect(202);
  const mail = [...ctx.mails].reverse().find((m) => m.to === email.toLowerCase());
  if (!mail) throw new Error('인증 메일이 없다');
  await ctx.api().post('/auth/verify-email').send({ token: mail.token }).expect(204);
  const res = await ctx.api().post('/auth/login').send({ email, password }).expect(200);
  const cookie = refreshCookieOf(res.headers['set-cookie']);
  const user = await ctx.prisma.user.findUniqueOrThrow({
    where: { email: email.toLowerCase() },
  });
  return {
    accessToken: res.body.accessToken as string,
    cookie,
    userId: user.id,
  };
}

// set-cookie 헤더에서 `sjs_refresh=...` 부분만 (요청 Cookie 헤더용)
export function refreshCookieOf(setCookie: string[] | string | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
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
}
