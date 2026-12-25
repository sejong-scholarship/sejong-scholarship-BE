import { validateEnv } from './env.validation.js';

const URL = 'postgresql://u@localhost:5432/sejong_scholarship_dev';
const SECRET = 'a'.repeat(32);
const PEPPER = 'p'.repeat(32);
const BASE = {
  DATABASE_URL: URL,
  JWT_SECRET: SECRET,
  STUDENT_ID_PEPPER: PEPPER,
};
const SMTP = { SMTP_USER: 'sender@example.com', SMTP_PASS: 'abcd efgh ijkl mnop' };

describe('validateEnv', () => {
  it('기본값', () => {
    expect(validateEnv(BASE)).toEqual({
      DATABASE_URL: URL,
      PORT: 4000,
      ADMIN_USERNAME: undefined,
      ADMIN_PASSWORD_HASH: undefined,
      ADMIN_JWT_SECRET: undefined,
      JWT_SECRET: SECRET,
      STUDENT_ID_PEPPER: PEPPER,
      PORTAL_AUTH_ENABLED: true,
      FR_ORIGIN: 'http://localhost:5173',
      EMAIL_VERIFICATION_ENABLED: true,
      MAIL_MOCK: true,
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: 465,
      SMTP_USER: undefined,
      SMTP_PASS: undefined,
      COOKIE_SECURE: false,
      TRUST_PROXY_HOPS: 0,
      REFRESH_COOKIE_PATH: '/api/auth',
    });
  });

  it('PORT 문자열을 숫자로', () => {
    expect(validateEnv({ ...BASE, PORT: '4100' }).PORT).toBe(4100);
  });

  it('DATABASE_URL 없으면 실패', () => {
    expect(() =>
      validateEnv({ JWT_SECRET: SECRET, STUDENT_ID_PEPPER: PEPPER }),
    ).toThrow(/DATABASE_URL/);
  });

  it('postgres 주소가 아니면 실패', () => {
    expect(() => validateEnv({ ...BASE, DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });

  it('PORT가 숫자가 아니면 실패', () => {
    expect(() => validateEnv({ ...BASE, PORT: 'abc' })).toThrow(/PORT/);
  });
});

describe('validateEnv — 관리자 로그인', () => {
  const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aGFzaA';
  const ADMIN_SECRET = 'b'.repeat(32);

  it('없거나 비면 undefined (관리자 API 비활성)', () => {
    const env = validateEnv({ ...BASE, ADMIN_USERNAME: '', ADMIN_PASSWORD_HASH: '' });
    expect(env.ADMIN_USERNAME).toBeUndefined();
    expect(env.ADMIN_PASSWORD_HASH).toBeUndefined();
    expect(env.ADMIN_JWT_SECRET).toBeUndefined();
  });

  it('있으면 그대로', () => {
    const env = validateEnv({
      ...BASE,
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD_HASH: HASH,
      ADMIN_JWT_SECRET: ADMIN_SECRET,
    });
    expect(env.ADMIN_USERNAME).toBe('admin');
    expect(env.ADMIN_PASSWORD_HASH).toBe(HASH);
    expect(env.ADMIN_JWT_SECRET).toBe(ADMIN_SECRET);
  });

  it('argon2id 해시가 아니면 실패', () => {
    expect(() => validateEnv({ ...BASE, ADMIN_PASSWORD_HASH: 'plain-password' })).toThrow(
      /ADMIN_PASSWORD_HASH/,
    );
  });

  it('ADMIN_JWT_SECRET이 짧거나 JWT_SECRET과 같으면 실패', () => {
    expect(() => validateEnv({ ...BASE, ADMIN_JWT_SECRET: 'short' })).toThrow(/ADMIN_JWT_SECRET/);
    expect(() => validateEnv({ ...BASE, ADMIN_JWT_SECRET: SECRET })).toThrow(/ADMIN_JWT_SECRET/);
  });
});

describe('validateEnv — 학생 인증', () => {
  it('JWT_SECRET 없거나 32자 미만이면 실패', () => {
    expect(() => validateEnv({ DATABASE_URL: URL })).toThrow(/JWT_SECRET/);
    expect(() => validateEnv({ DATABASE_URL: URL, JWT_SECRET: 'a'.repeat(31) })).toThrow(
      /JWT_SECRET/,
    );
  });

  it('STUDENT_ID_PEPPER 없거나 32자 미만이면 실패', () => {
    const base = { DATABASE_URL: URL, JWT_SECRET: SECRET };
    expect(() => validateEnv(base)).toThrow(/STUDENT_ID_PEPPER/);
    expect(() =>
      validateEnv({ ...base, STUDENT_ID_PEPPER: 'p'.repeat(31) }),
    ).toThrow(/STUDENT_ID_PEPPER/);
  });

  it('PORTAL_AUTH_ENABLED는 기본 true, false로 끌 수 있고 잘못된 값은 실패', () => {
    expect(
      validateEnv({ ...BASE, PORTAL_AUTH_ENABLED: 'false' })
        .PORTAL_AUTH_ENABLED,
    ).toBe(false);
    expect(
      validateEnv({ ...BASE, PORTAL_AUTH_ENABLED: 'true' }).PORTAL_AUTH_ENABLED,
    ).toBe(true);
    expect(() => validateEnv({ ...BASE, PORTAL_AUTH_ENABLED: 'no' })).toThrow(
      /PORTAL_AUTH_ENABLED/,
    );
  });

  it('옛 ALLOWED_EMAIL_DOMAINS는 있어도 무시 (도메인 제한 없음)', () => {
    const env = validateEnv({ ...BASE, ALLOWED_EMAIL_DOMAINS: 'sju.ac.kr' });
    expect(env).not.toHaveProperty('ALLOWED_EMAIL_DOMAINS');
  });

  it('FR_ORIGIN은 origin으로 정규화, 잘못되면 실패', () => {
    expect(validateEnv({ ...BASE, FR_ORIGIN: 'https://app.example.com/' }).FR_ORIGIN).toBe(
      'https://app.example.com',
    );
    expect(() => validateEnv({ ...BASE, FR_ORIGIN: 'not a url' })).toThrow(/FR_ORIGIN/);
    expect(() => validateEnv({ ...BASE, FR_ORIGIN: 'ftp://x.com' })).toThrow(/FR_ORIGIN/);
  });

  it('MAIL_MOCK · COOKIE_SECURE는 true/false만', () => {
    expect(validateEnv({ ...BASE, ...SMTP, MAIL_MOCK: 'false' }).MAIL_MOCK).toBe(false);
    expect(validateEnv({ ...BASE, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
    expect(() => validateEnv({ ...BASE, MAIL_MOCK: 'yes' })).toThrow(/MAIL_MOCK/);
  });
});

describe('validateEnv — TRUST_PROXY_HOPS', () => {
  it('기본 0, 정수는 그대로', () => {
    expect(validateEnv(BASE).TRUST_PROXY_HOPS).toBe(0);
    expect(validateEnv({ ...BASE, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);
  });

  it.each(['true', '-1', '1.5', 'abc'])('%s는 거부 (true 금지)', (v) => {
    expect(() => validateEnv({ ...BASE, TRUST_PROXY_HOPS: v })).toThrow(/TRUST_PROXY_HOPS/);
  });
});

describe('validateEnv — 운영 위험 기본값', () => {
  const PROD = { ...BASE, NODE_ENV: 'production' };

  it('production에서 MAIL_MOCK=true면 시작 거부', () => {
    expect(() => validateEnv({ ...PROD, MAIL_MOCK: 'true' })).toThrow(/MAIL_MOCK/);
    expect(() => validateEnv(PROD)).toThrow(/MAIL_MOCK/); // 기본값도 true
  });

  it('production에서 FR_ORIGIN이 https인데 COOKIE_SECURE=false면 시작 거부', () => {
    const base = {
      ...PROD,
      ...SMTP,
      MAIL_MOCK: 'false',
      FR_ORIGIN: 'https://scholar.example.com',
    };
    expect(() => validateEnv({ ...base, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
    expect(() => validateEnv(base)).toThrow(/COOKIE_SECURE/);
    expect(validateEnv({ ...base, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
  });

  it('메일 인증을 끄면 production에서도 메일 설정 없이 시작한다', () => {
    const env = validateEnv({ ...PROD, EMAIL_VERIFICATION_ENABLED: 'false' });
    expect(env.EMAIL_VERIFICATION_ENABLED).toBe(false);
  });

  it('메일을 실제로 보내려면 SMTP 계정이 필요하다', () => {
    const base = { ...BASE, MAIL_MOCK: 'false' };
    expect(() => validateEnv(base)).toThrow(/SMTP_USER/);
    expect(() => validateEnv({ ...base, SMTP_USER: SMTP.SMTP_USER })).toThrow(/SMTP_PASS/);
    // 앱 비밀번호는 띄어쓰기째 붙여넣어도 된다
    expect(validateEnv({ ...base, ...SMTP }).SMTP_PASS).toBe('abcdefghijklmnop');
    expect(() => validateEnv({ ...base, ...SMTP, SMTP_PORT: 'x' })).toThrow(/SMTP_PORT/);
  });

  it('production이 아니면 막지 않는다', () => {
    expect(() => validateEnv({ ...BASE, NODE_ENV: 'development' })).not.toThrow();
  });
});

describe('validateEnv — REFRESH_COOKIE_PATH', () => {
  it('기본 /api/auth, 지정하면 그 값', () => {
    expect(validateEnv(BASE).REFRESH_COOKIE_PATH).toBe('/api/auth');
    expect(validateEnv({ ...BASE, REFRESH_COOKIE_PATH: '/auth' }).REFRESH_COOKIE_PATH).toBe(
      '/auth',
    );
  });

  it.each(['auth', 'http://x/auth', '/a b', '/a;b'])('%s는 거부', (v) => {
    expect(() => validateEnv({ ...BASE, REFRESH_COOKIE_PATH: v })).toThrow(/REFRESH_COOKIE_PATH/);
  });
});
