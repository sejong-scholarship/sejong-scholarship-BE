import { ApiException } from '../common/api-exception.js';
import {
  PortalAuthError,
  type PortalAuthenticator,
  type PortalProfile,
} from './portal-authenticator.js';
import { verifyWithPortal } from './portal-verification.js';

const PW = 'S3cret-portal-pw!'; // gitleaks:allow
const ok: PortalProfile = {
  studentId: '21000000',
  major: '컴퓨터공학과',
  grade: '3학년',
  status: '재학',
};

// 가짜 인증기. 실제 포털에는 요청하지 않는다.
const fake = (
  impl: () => Promise<PortalProfile>,
): PortalAuthenticator & { calls: number } => {
  const f = {
    calls: 0,
    authenticate: () => {
      f.calls++;
      return impl();
    },
  };
  return f;
};

async function failure(p: Promise<unknown>): Promise<ApiException> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiException) return e;
    throw e;
  }
  throw new Error('실패해야 한다');
}

describe('verifyWithPortal', () => {
  it('재학이면 성공', async () => {
    const r = await verifyWithPortal(
      fake(() => Promise.resolve(ok)),
      '21000000',
      PW,
    );
    expect(r.enrollment).toBe('enrolled');
    expect(r.profile.major).toBe('컴퓨터공학과');
  });

  it('휴학도 성공 (on_leave)', async () => {
    const r = await verifyWithPortal(
      fake(() => Promise.resolve({ ...ok, status: '휴학' })),
      '21000000',
      PW,
    );
    expect(r.enrollment).toBe('on_leave');
  });

  it.each(['졸업', '제적', '수료', '자퇴'])(
    '학적 %s → 403 NOT_ENROLLED',
    async (status) => {
      const e = await failure(
        verifyWithPortal(
          fake(() => Promise.resolve({ ...ok, status })),
          '21000000',
          PW,
        ),
      );
      expect([e.getStatus(), e.code]).toEqual([403, 'NOT_ENROLLED']);
    },
  );

  it('학적 상태가 비어 있으면(예상 못 한 응답) 503', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() => Promise.resolve({ ...ok, status: '' })),
        '21000000',
        PW,
      ),
    );
    expect([e.getStatus(), e.code]).toEqual([503, 'PORTAL_UNAVAILABLE']);
  });

  it('인증 실패 → 400 PORTAL_AUTH_FAILED', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() => Promise.reject(new PortalAuthError('auth_failed'))),
        '1',
        PW,
      ),
    );
    expect([e.getStatus(), e.code]).toEqual([400, 'PORTAL_AUTH_FAILED']);
  });

  it('계정 이용 불가(기간 만료·차단) → 403 NOT_ENROLLED', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() => Promise.reject(new PortalAuthError('account_unavailable'))),
        '1',
        PW,
      ),
    );
    expect([e.getStatus(), e.code]).toEqual([403, 'NOT_ENROLLED']);
  });

  it.each([
    [
      '네트워크',
      () =>
        Promise.reject(new PortalAuthError('unavailable', 'CONNECTION_FAILED')),
    ],
    ['알 수 없는 예외', () => Promise.reject(new Error('boom'))],
    ['빈 응답', () => Promise.resolve(undefined as unknown as PortalProfile)],
  ])('%s → 503 PORTAL_UNAVAILABLE', async (_name, impl) => {
    const e = await failure(verifyWithPortal(fake(impl), '21000000', PW));
    expect([e.getStatus(), e.code]).toEqual([503, 'PORTAL_UNAVAILABLE']);
  });

  it('시간 초과 → 503 (끝나지 않는 포털)', async () => {
    const started = Date.now();
    const e = await failure(
      verifyWithPortal(
        fake(() => new Promise<PortalProfile>(() => undefined)),
        '21000000',
        PW,
        30,
      ),
    );
    expect([e.getStatus(), e.code]).toEqual([503, 'PORTAL_UNAVAILABLE']);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('기본 타임아웃은 15초', async () => {
    const { PORTAL_TIMEOUT_MS } = await import('./portal-verification.js');
    expect(PORTAL_TIMEOUT_MS).toBe(15_000);
  });

  it('어떤 실패 응답에도 비밀번호·학번이 없다', async () => {
    const impls: Array<() => Promise<PortalProfile>> = [
      () =>
        Promise.reject(
          new PortalAuthError('auth_failed', 'AUTHENTICATION_FAILED'),
        ),
      () => Promise.reject(new Error(`내부 오류 id=21000000 pw=${PW}`)),
      () => Promise.resolve({ ...ok, status: '졸업' }),
      () => new Promise<PortalProfile>(() => undefined),
    ];
    for (const impl of impls) {
      const e = await failure(verifyWithPortal(fake(impl), '21000000', PW, 20));
      const dump = JSON.stringify([e.getResponse(), e.message, e.stack]);
      expect(dump).not.toContain(PW);
      expect(dump).not.toContain('21000000');
    }
  });

  it('ACCOUNT_LOCKED는 403 PORTAL_ACCOUNT_LOCKED', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() =>
          Promise.reject(
            new PortalAuthError('account_locked', 'ACCOUNT_LOCKED'),
          ),
        ),
        '21000000',
        PW,
      ),
    );
    expect(e.getStatus()).toBe(403);
    expect(e.code).toBe('PORTAL_ACCOUNT_LOCKED');
    expect(e.message).toBe(
      '포털 계정이 잠겼습니다 — 포털에서 비밀번호를 재설정하세요',
    );
  });

  it('포털이 돌려준 학번이 다르면 400 PORTAL_AUTH_FAILED (503 아님)', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() => Promise.resolve({ ...ok, studentId: '21999999' })),
        '21000000',
        PW,
      ),
    );
    expect(e.getStatus()).toBe(400);
    expect(e.code).toBe('PORTAL_AUTH_FAILED');
  });

  it('학번 비교는 공백·대소문자를 정규화하고, 결과에는 포털 값(정규화)을 싣는다', async () => {
    const r = await verifyWithPortal(
      fake(() => Promise.resolve({ ...ok, studentId: ' 2100a000 ' })),
      '2100A000',
      PW,
    );
    expect(r.studentId).toBe('2100a000');
  });

  it('포털 학번이 비어 있으면 거부', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() => Promise.resolve({ ...ok, studentId: '' })),
        '21000000',
        PW,
      ),
    );
    expect(e.code).toBe('PORTAL_AUTH_FAILED');
  });

  it('PortalAuthError는 cause로 남겨 서버 로그에서 detail을 볼 수 있다', async () => {
    const e = await failure(
      verifyWithPortal(
        fake(() =>
          Promise.reject(
            new PortalAuthError('unavailable', 'CONNECTION_FAILED'),
          ),
        ),
        '21000000',
        PW,
      ),
    );
    expect((e.cause as PortalAuthError).detail).toBe('CONNECTION_FAILED');
  });
});
