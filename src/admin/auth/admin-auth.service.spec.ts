import type { ConfigService } from '@nestjs/config';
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
