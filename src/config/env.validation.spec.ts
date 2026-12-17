import { validateEnv } from './env.validation.js';

const URL = 'postgresql://u@localhost:5432/sejong_scholarship_dev';

describe('validateEnv', () => {
  it('PORT 없으면 4000', () => {
    expect(validateEnv({ DATABASE_URL: URL })).toEqual({ DATABASE_URL: URL, PORT: 4000 });
  });

  it('PORT 문자열을 숫자로', () => {
    expect(validateEnv({ DATABASE_URL: URL, PORT: '4100' }).PORT).toBe(4100);
  });

  it('DATABASE_URL 없으면 실패', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('postgres 주소가 아니면 실패', () => {
    expect(() => validateEnv({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });

  it('PORT가 숫자가 아니면 실패', () => {
    expect(() => validateEnv({ DATABASE_URL: URL, PORT: 'abc' })).toThrow(/PORT/);
  });
});

describe('validateEnv — ADMIN_TOKEN', () => {
  it('없거나 비면 undefined (관리자 API 비활성)', () => {
    expect(validateEnv({ DATABASE_URL: URL }).ADMIN_TOKEN).toBeUndefined();
    expect(validateEnv({ DATABASE_URL: URL, ADMIN_TOKEN: '' }).ADMIN_TOKEN).toBeUndefined();
  });

  it('있으면 그대로', () => {
    expect(validateEnv({ DATABASE_URL: URL, ADMIN_TOKEN: 'abc123' }).ADMIN_TOKEN).toBe('abc123');
  });
});
