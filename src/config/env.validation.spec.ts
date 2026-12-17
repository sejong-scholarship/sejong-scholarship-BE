import { validateEnv } from './env.validation.js';

const URL = 'postgresql://u@localhost:5432/sejong_scholarship_dev';
const SECRET = 'a'.repeat(32);
const BASE = { DATABASE_URL: URL, JWT_SECRET: SECRET };

describe('validateEnv', () => {
  it('기본값', () => {
    expect(validateEnv(BASE)).toEqual({
      DATABASE_URL: URL,
      PORT: 4000,
      ADMIN_TOKEN: undefined,
      JWT_SECRET: SECRET,
      ALLOWED_EMAIL_DOMAINS: ['sju.ac.kr', 'sejong.ac.kr'],
      FR_ORIGIN: 'http://localhost:5173',
      MAIL_MOCK: true,
      COOKIE_SECURE: false,
    });
  });

  it('PORT 문자열을 숫자로', () => {
    expect(validateEnv({ ...BASE, PORT: '4100' }).PORT).toBe(4100);
  });

  it('DATABASE_URL 없으면 실패', () => {
    expect(() => validateEnv({ JWT_SECRET: SECRET })).toThrow(/DATABASE_URL/);
  });

  it('postgres 주소가 아니면 실패', () => {
    expect(() => validateEnv({ ...BASE, DATABASE_URL: 'mysql://x' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('PORT가 숫자가 아니면 실패', () => {
    expect(() => validateEnv({ ...BASE, PORT: 'abc' })).toThrow(/PORT/);
  });
});

describe('validateEnv — ADMIN_TOKEN', () => {
  it('없거나 비면 undefined (관리자 API 비활성)', () => {
    expect(validateEnv(BASE).ADMIN_TOKEN).toBeUndefined();
    expect(
      validateEnv({ ...BASE, ADMIN_TOKEN: '' }).ADMIN_TOKEN,
    ).toBeUndefined();
  });

  it('있으면 그대로', () => {
    expect(validateEnv({ ...BASE, ADMIN_TOKEN: 'abc123' }).ADMIN_TOKEN).toBe(
      'abc123',
    );
  });
});

describe('validateEnv — 학생 인증', () => {
  it('JWT_SECRET 없거나 32자 미만이면 실패', () => {
    expect(() => validateEnv({ DATABASE_URL: URL })).toThrow(/JWT_SECRET/);
    expect(() =>
      validateEnv({ DATABASE_URL: URL, JWT_SECRET: 'a'.repeat(31) }),
    ).toThrow(/JWT_SECRET/);
  });

  it('ALLOWED_EMAIL_DOMAINS는 쉼표 구분·소문자 정규화', () => {
    const env = validateEnv({
      ...BASE,
      ALLOWED_EMAIL_DOMAINS: ' SJU.ac.kr , example.edu ',
    });
    expect(env.ALLOWED_EMAIL_DOMAINS).toEqual(['sju.ac.kr', 'example.edu']);
  });

  it('도메인 형식이 이상하면 실패', () => {
    expect(() =>
      validateEnv({ ...BASE, ALLOWED_EMAIL_DOMAINS: 'a@b.com' }),
    ).toThrow(/ALLOWED_EMAIL_DOMAINS/);
  });

  it('FR_ORIGIN은 origin으로 정규화, 잘못되면 실패', () => {
    expect(
      validateEnv({ ...BASE, FR_ORIGIN: 'https://app.example.com/' }).FR_ORIGIN,
    ).toBe('https://app.example.com');
    expect(() => validateEnv({ ...BASE, FR_ORIGIN: 'not a url' })).toThrow(
      /FR_ORIGIN/,
    );
    expect(() => validateEnv({ ...BASE, FR_ORIGIN: 'ftp://x.com' })).toThrow(
      /FR_ORIGIN/,
    );
  });

  it('MAIL_MOCK · COOKIE_SECURE는 true/false만', () => {
    expect(validateEnv({ ...BASE, MAIL_MOCK: 'false' }).MAIL_MOCK).toBe(false);
    expect(validateEnv({ ...BASE, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(
      true,
    );
    expect(() => validateEnv({ ...BASE, MAIL_MOCK: 'yes' })).toThrow(
      /MAIL_MOCK/,
    );
  });
});
