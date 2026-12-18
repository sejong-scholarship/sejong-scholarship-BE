import type { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import type { Env } from '../../config/env.validation.js';
import { AdminAuthService } from './admin-auth.service.js';

function serviceWith(env: Partial<Env>): AdminAuthService {
  const config = { get: (k: keyof Env) => env[k] } as unknown as ConfigService<Env, true>;
  return new AdminAuthService(config, undefined as never, undefined as never);
}

describe('AdminAuthService.credentials', () => {
  const full = { ADMIN_USERNAME: 'a', ADMIN_PASSWORD_HASH: '$argon2id$x', ADMIN_JWT_SECRET: 's' };

  it('세 값이 모두 있으면 돌려준다', () => {
    expect(serviceWith(full).credentials()).toEqual({
      username: 'a',
      passwordHash: '$argon2id$x',
      jwtSecret: 's',
    });
  });

  it.each(['ADMIN_USERNAME', 'ADMIN_PASSWORD_HASH', 'ADMIN_JWT_SECRET'] as const)(
    '%s가 없으면 undefined (관리자 API 꺼짐)',
    (key) => {
      expect(serviceWith({ ...full, [key]: undefined }).credentials()).toBeUndefined();
    },
  );
});

describe('AdminAuthService 가짜 해시 (아이디가 틀렸을 때의 검증 비용)', () => {
  it('설정된 해시와 같은 m·t·p로 만든다', async () => {
    const real = await argon2.hash('irrelevant-test-value', {
      type: argon2.argon2id,
      memoryCost: 4096,
      timeCost: 2,
      parallelism: 1,
    });
    const svc = serviceWith({}) as unknown as { getDummyHash(h: string): Promise<string> };
    const dummy = await svc.getDummyHash(real);
    expect(dummy).toMatch(/^\$argon2id\$v=19\$m=4096,t=2,p=1\$/);
    expect(dummy).not.toBe(real);
  });
});
