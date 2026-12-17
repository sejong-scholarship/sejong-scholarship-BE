import { NotFoundException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation.js';
import { AdminTokenGuard, tokensMatch } from './admin-token.guard.js';

describe('tokensMatch', () => {
  it('같으면 true', () => {
    expect(tokensMatch('secret-token', 'secret-token')).toBe(true);
  });

  it('다르면 false', () => {
    expect(tokensMatch('secret-token', 'secret-tokem')).toBe(false);
  });

  it('길이가 다르면 false', () => {
    expect(tokensMatch('secret-token', 'secret')).toBe(false);
    expect(tokensMatch('secret', 'secret-token')).toBe(false);
  });

  it('서버 키나 요청 키가 비면 false', () => {
    expect(tokensMatch(undefined, 'x')).toBe(false);
    expect(tokensMatch('', '')).toBe(false);
    expect(tokensMatch('secret', undefined)).toBe(false);
  });

  it('멀티바이트 문자도 바이트 길이로 비교', () => {
    expect(tokensMatch('키값', '키값')).toBe(true);
    expect(tokensMatch('키값', 'ab')).toBe(false);
  });
});

describe('AdminTokenGuard', () => {
  function guardWith(adminToken: string | undefined) {
    const config = { get: vi.fn(() => adminToken) } as unknown as ConfigService<
      Env,
      true
    >;
    return new AdminTokenGuard(config);
  }

  function contextWith(
    headers: Record<string, string | string[]>,
  ): ExecutionContext {
    const req = { headers, method: 'GET', originalUrl: '/admin/session' };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
  }

  it('토큰이 맞으면 통과', () => {
    expect(
      guardWith('k1').canActivate(contextWith({ 'x-admin-token': 'k1' })),
    ).toBe(true);
  });

  it('토큰이 없으면 404', () => {
    expect(() => guardWith('k1').canActivate(contextWith({}))).toThrow(
      NotFoundException,
    );
  });

  it('토큰이 틀리면 404', () => {
    expect(() =>
      guardWith('k1').canActivate(contextWith({ 'x-admin-token': 'k2' })),
    ).toThrow(NotFoundException);
  });

  it('헤더가 여러 개면 404', () => {
    expect(() =>
      guardWith('k1').canActivate(
        contextWith({ 'x-admin-token': ['k1', 'k1'] }),
      ),
    ).toThrow(NotFoundException);
  });

  it('서버에 ADMIN_TOKEN이 없으면 무엇을 보내도 404', () => {
    expect(() =>
      guardWith(undefined).canActivate(contextWith({ 'x-admin-token': '' })),
    ).toThrow(NotFoundException);
  });
});
