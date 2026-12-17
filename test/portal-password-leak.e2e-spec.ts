import type { INestApplication } from '@nestjs/common';
import { PortalAuthError } from '../src/student-verification/portal-authenticator.js';
import {
  PASSWORD,
  type TestContext,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

// 포털 비밀번호가 어떤 응답·로그·DB에도 남지 않는지 (agent-rules 데이터·보안).
const SECRET = 'LeakCanary-Pw-7q4x9z'; // gitleaks:allow
const SID = '21000002';

describe('포털 비밀번호 비노출 (e2e)', () => {
  let ctx: TestContext;
  let output: string[];
  const spies: Array<() => void> = [];

  const capture = () => {
    output = [];
    const hook = (stream: NodeJS.WriteStream) => {
      const orig = stream.write.bind(stream);
      stream.write = ((chunk: unknown, ...rest: unknown[]) => {
        output.push(
          typeof chunk === 'string'
            ? chunk
            : Buffer.from(chunk as Uint8Array).toString(),
        );
        return (orig as (...a: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof stream.write;
      spies.push(() => (stream.write = orig as typeof stream.write));
    };
    hook(process.stdout);
    hook(process.stderr);
    for (const m of ['log', 'error', 'warn', 'debug', 'info'] as const) {
      const orig = console[m];
      console[m] = (...a: unknown[]) => {
        output.push(
          a
            .map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
            .join(' '),
        );
      };
      spies.push(() => (console[m] = orig));
    }
  };
  const release = () => {
    while (spies.length) spies.pop()?.();
  };

  beforeAll(async () => {
    capture();
    ctx = await createTestApp();
    // 테스트 모듈은 기본으로 error만 찍는다. 모든 수준을 켜서 비밀번호가 어느 로그에도 없음을 본다.
    const record = (...a: unknown[]) =>
      output.push(
        a
          .map((x) =>
            typeof x === 'string'
              ? x
              : String(x instanceof Error ? x.stack : JSON.stringify(x)),
          )
          .join(' '),
      );
    ctx.app.useLogger({
      log: record,
      error: record,
      warn: record,
      debug: record,
      verbose: record,
    });
  });
  beforeEach(() => cleanUsers(ctx));
  afterAll(async () => {
    release();
    await ctx.prisma.user.deleteMany();
    await (ctx.app as INestApplication).close();
  });

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('성공·실패·검증 오류·잘못된 JSON 모두에서 응답·로그·DB에 비밀번호(와 학번 원문)가 없다', async () => {
    const { accessToken, userId } = await registerAndLogin(
      ctx,
      'leak@gmail.com',
      PASSWORD,
      false,
    );
    const bodies: string[] = [];
    const post = async (body: unknown, raw = false) => {
      const req = ctx
        .api()
        .post('/me/student-verification/portal')
        .set(bearer(accessToken))
        .set('Content-Type', 'application/json');
      const res = await req.send(raw ? (body as string) : JSON.stringify(body));
      bodies.push(
        JSON.stringify([res.status, res.body, res.text, res.headers]),
      );
      return res;
    };

    // 1) 성공
    await post({ studentId: SID, password: SECRET });
    // 2) 로그인 실패, 3) 장애, 4) 졸업, 5) 라이브러리가 비밀번호를 메시지에 실어 던진 경우
    ctx.limiter.reset();
    ctx.portal.result = new PortalAuthError('auth_failed');
    await post({ studentId: SID, password: SECRET });
    ctx.portal.result = new PortalAuthError('unavailable', 'CONNECTION_FAILED');
    await post({ studentId: SID, password: SECRET });
    ctx.portal.result = {
      major: '컴퓨터공학과',
      grade: '4학년',
      status: '졸업',
    };
    await post({ studentId: SID, password: SECRET });
    ctx.portal.result = new Error(`unexpected: id=${SID} password=${SECRET}`);
    await post({ studentId: SID, password: SECRET });
    // 6) 검증 오류 (잘못된 학번 형식 + 허용되지 않은 필드)
    await post({ studentId: 'bad', password: SECRET });
    await post({ studentId: SID, password: SECRET, extra: SECRET });
    // 7) 깨진 JSON (본문 일부가 파서 오류 메시지에 실릴 수 있는 경로)
    await post(`{"studentId":"${SID}","password":"${SECRET}"`, true);
    await post(`{"studentId":"${SID}","password":"${SECRET}",}`, true);
    // 따옴표 없는 값, 폼 인코딩 본문을 JSON으로 보낸 경우 (파서 오류 메시지에 본문 조각이 실린다)
    await post(`{"studentId":"${SID}","password":${SECRET}}`, true);
    await post(`{"password":${SECRET}`, true);
    await post(`password=${SECRET}&studentId=${SID}`, true);
    await post(`studentId=${SID}&password=${SECRET}`, true);
    // 8) 429
    ctx.portal.result = new PortalAuthError('auth_failed');
    for (let i = 0; i < 4; i++)
      await post({ studentId: SID, password: SECRET });
    // 9) 비활성 판정 경로는 별도 파일에서

    await new Promise((r) => setTimeout(r, 100));
    const logs = output.join('\n');
    const responses = bodies.join('\n');
    const user = JSON.stringify(
      await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    );
    const tables = JSON.stringify([
      await ctx.prisma.emailVerification.findMany(),
      await ctx.prisma.refreshToken.findMany(),
      await ctx.prisma.profile.findMany(),
    ]);

    expect(bodies.length).toBeGreaterThan(10);
    for (const text of [responses, logs, user, tables]) {
      expect(text).not.toContain(SECRET);
    }
    // 학번 원문은 요청 응답·DB에 없어야 한다 (로그에도 없어야 함)
    for (const text of [responses, logs, user, tables]) {
      expect(text).not.toContain(SID);
    }
    // 로그에는 실제로 뭔가 찍혔다 (가로채기가 동작함을 확인)
    expect(logs).toContain('포털 인증 거부');
    // 깨진 JSON은 서버가 처리하지 못한 오류가 아니라 400으로 끝난다
    expect(
      bodies.some((b) => b.startsWith('[400,') && b.includes('JSON')),
    ).toBe(true);
    // 깨진 JSON 400은 고정 문구만 돌려준다 (본문 조각 없음)
    const broken = bodies.filter((b) => b.includes('올바른 JSON이 아닙니다'));
    expect(broken.length).toBeGreaterThanOrEqual(6);
    // 파서 오류 메시지의 본문 조각(비밀번호 앞부분)도 나오지 않는다
    expect(responses).not.toContain(SECRET.slice(0, 6));
    expect(logs).not.toContain(SECRET.slice(0, 6));
  });

  it('요청 DTO를 문자열·JSON으로 만들어도 비밀번호가 나오지 않는다', async () => {
    const { PortalVerifyDto } =
      await import('../src/student-verification/student-verification.dto.js');
    const dto = Object.assign(new PortalVerifyDto(), {
      studentId: SID,
      password: SECRET,
    });
    expect(JSON.stringify(dto)).not.toContain(SECRET);
    expect(String(dto)).not.toContain(SECRET);
    const { classToPlain } = await import('class-transformer');
    expect(JSON.stringify(classToPlain(dto))).not.toContain(SECRET);
  });
});
