import { ErrorCode, SejongAuthError } from 'pro-sejongpeia';
import { PortalAuthError } from './portal-authenticator.js';
import {
  ProSejongpeiaAuthenticator,
  classify,
} from './pro-sejongpeia.authenticator.js';

describe('classify (pro-sejongpeia 오류 → PortalAuthError)', () => {
  it.each([
    [ErrorCode.AUTHENTICATION_FAILED, 'auth_failed'],
    [ErrorCode.ACCOUNT_LOCKED, 'auth_failed'],
    [ErrorCode.INVALID_INPUT, 'auth_failed'],
    [ErrorCode.ACCOUNT_UNAVAILABLE, 'account_unavailable'],
    [ErrorCode.CONNECTION_FAILED, 'unavailable'],
    [ErrorCode.CONNECTION_TIMEOUT, 'unavailable'],
    [ErrorCode.SESSION_ERROR, 'unavailable'],
    [ErrorCode.DATA_FETCH_FAILED, 'unavailable'],
    [ErrorCode.PARSE_ERROR, 'unavailable'],
    [ErrorCode.SSL_CONFIGURATION_ERROR, 'unavailable'],
  ])('%s → %s', (code, kind) => {
    expect(classify(new SejongAuthError(code)).kind).toBe(kind);
  });

  it('알 수 없는 예외는 unavailable이고 원본 메시지를 싣지 않는다', () => {
    const e = classify(new Error('pw=secret'));
    expect(e.kind).toBe('unavailable');
    expect(e.message).not.toContain('secret');
  });
});

describe('ProSejongpeiaAuthenticator', () => {
  // 실제 포털에 요청하지 않도록 라이브러리 클라이언트를 가짜로 바꾼다.
  function withClient(
    authenticate: () => Promise<unknown>,
  ): ProSejongpeiaAuthenticator {
    const a = new ProSejongpeiaAuthenticator();
    (
      a as unknown as { client: { authenticate: () => Promise<unknown> } }
    ).client = { authenticate };
    return a;
  }

  it('major·grade·status만 꺼내고 이름·연락처 등은 버린다', async () => {
    const a = withClient(() =>
      Promise.resolve({
        major: '컴퓨터공학과',
        grade: '3학년',
        status: '재학',
        name: '홍길동',
        email: 'x@y.z',
        phoneNumber: '010-0000-0000',
      }),
    );
    const r = await a.authenticate('21000000', 'pw');
    expect(r).toEqual({
      major: '컴퓨터공학과',
      grade: '3학년',
      status: '재학',
    });
  });

  it('라이브러리 오류를 PortalAuthError로 바꾼다', async () => {
    const a = withClient(() =>
      Promise.reject(new SejongAuthError(ErrorCode.AUTHENTICATION_FAILED)),
    );
    await expect(a.authenticate('21000000', 'pw')).rejects.toBeInstanceOf(
      PortalAuthError,
    );
  });
});
