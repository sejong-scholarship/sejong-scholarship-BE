export interface Env {
  DATABASE_URL: string;
  PORT: number;
  /** 관리자 아이디. ADMIN_USERNAME·ADMIN_PASSWORD_HASH·ADMIN_JWT_SECRET 중 하나라도 비면 /admin/* 전체 404. */
  ADMIN_USERNAME?: string;
  /** 관리자 비밀번호의 argon2id 인코딩 해시 (`npm run admin:hash`). */
  ADMIN_PASSWORD_HASH?: string;
  /** 관리자 JWT 서명 키. 학생 JWT_SECRET과 달라야 한다. 32자 이상. */
  ADMIN_JWT_SECRET?: string;
  /** access JWT 서명 키. 32자 이상 필수. */
  JWT_SECRET: string;
  /** 학번 HMAC-SHA256 키 (PRD-008). 32자 이상 필수. 바꾸면 기존 학번 해시와 맞지 않는다. */
  STUDENT_ID_PEPPER: string;
  /** false면 포털 인증(STU-1)이 503. 기본 true. */
  PORTAL_AUTH_ENABLED: boolean;
  /** 프론트 주소. CORS 허용 출처이자 인증 메일 링크의 기준. */
  FR_ORIGIN: string;
  /** false면 메일을 보내지 않고 가입·학교 메일 인증을 바로 통과시킨다 (메일을 쓸 수 없을 때의 비상 스위치). 기본 true. */
  EMAIL_VERIFICATION_ENABLED: boolean;
  /** true면 메일 대신 링크를 서버 로그에 출력. */
  MAIL_MOCK: boolean;
  SMTP_HOST: string;
  SMTP_PORT: number;
  /** 보내는 계정이자 발신 주소. 인증을 켜고 MAIL_MOCK=false면 SMTP_PASS와 함께 필수. */
  SMTP_USER?: string;
  /** Gmail은 계정 비밀번호가 아니라 앱 비밀번호. */
  SMTP_PASS?: string;
  /** refresh 쿠키에 Secure 속성을 붙일지 (HTTPS 배포 때 true). */
  COOKIE_SECURE: boolean;
  /** refresh 쿠키 Path. 브라우저가 보는 URL 기준: FR이 /api 프록시를 쓰면 /api/auth(기본), BE를 직접 호출하면 /auth. */
  REFRESH_COOKIE_PATH: string;
  /** 앞단 프록시(로드밸런서 등) 개수. 0이면 X-Forwarded-For를 믿지 않는다. `true`는 허용하지 않는다. */
  TRUST_PROXY_HOPS: number;
}

export const DEFAULT_FR_ORIGIN = 'http://localhost:5173';
const MIN_JWT_SECRET_LENGTH = 32;
const MIN_PEPPER_LENGTH = 32;

function nonEmpty(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

function parseBool(raw: unknown, name: string, fallback: boolean): boolean {
  if (raw === undefined || raw === '') return fallback;
  if (raw === true || raw === 'true') return true;
  if (raw === false || raw === 'false') return false;
  throw new Error(`${name}은 true 또는 false여야 합니다`);
}

// 앱 시작 시 환경변수를 검사한다. 값이 없거나 틀리면 바로 실패해 원인을 알 수 있게.
export function validateEnv(raw: Record<string, unknown>): Env {
  const url = raw.DATABASE_URL;
  if (typeof url !== 'string' || !/^postgres(ql)?:\/\//.test(url)) {
    throw new Error('DATABASE_URL이 없거나 postgresql:// 형식이 아닙니다 (.env.example 참고)');
  }
  const port = raw.PORT === undefined || raw.PORT === '' ? 4000 : Number(raw.PORT);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`PORT 값이 올바르지 않습니다: ${String(raw.PORT)}`);
  }
  const adminUsername = nonEmpty(raw.ADMIN_USERNAME);
  const adminPasswordHash = nonEmpty(raw.ADMIN_PASSWORD_HASH);
  const adminJwtSecret = nonEmpty(raw.ADMIN_JWT_SECRET);
  if (adminPasswordHash !== undefined && !adminPasswordHash.startsWith('$argon2id$')) {
    throw new Error('ADMIN_PASSWORD_HASH는 argon2id 해시여야 합니다 (npm run admin:hash)');
  }
  if (adminJwtSecret !== undefined) {
    if (adminJwtSecret.length < MIN_JWT_SECRET_LENGTH) {
      throw new Error(
        `ADMIN_JWT_SECRET이 ${MIN_JWT_SECRET_LENGTH}자보다 짧습니다 (openssl rand -hex 32)`,
      );
    }
    if (adminJwtSecret === raw.JWT_SECRET) {
      throw new Error('ADMIN_JWT_SECRET은 학생용 JWT_SECRET과 달라야 합니다');
    }
  }

  const jwtSecret = raw.JWT_SECRET;
  if (typeof jwtSecret !== 'string' || jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET이 없거나 ${MIN_JWT_SECRET_LENGTH}자보다 짧습니다 (openssl rand -hex 32)`,
    );
  }

  const pepper = raw.STUDENT_ID_PEPPER;
  if (typeof pepper !== 'string' || pepper.length < MIN_PEPPER_LENGTH) {
    throw new Error(
      `STUDENT_ID_PEPPER가 없거나 ${MIN_PEPPER_LENGTH}자보다 짧습니다 (openssl rand -hex 32)`,
    );
  }
  const portalAuthEnabled = parseBool(
    raw.PORTAL_AUTH_ENABLED,
    'PORTAL_AUTH_ENABLED',
    true,
  );

  const frRaw =
    typeof raw.FR_ORIGIN === 'string' && raw.FR_ORIGIN.trim() !== ''
      ? raw.FR_ORIGIN.trim()
      : DEFAULT_FR_ORIGIN;
  let frOrigin: string;
  try {
    const u = new URL(frRaw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
    frOrigin = u.origin; // 끝의 슬래시·경로 제거
  } catch {
    throw new Error(`FR_ORIGIN이 올바른 http(s) 주소가 아닙니다: ${frRaw}`);
  }

  const hopsRaw = raw.TRUST_PROXY_HOPS;
  const hops = hopsRaw === undefined || hopsRaw === '' ? 0 : Number(hopsRaw);
  if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
    throw new Error('TRUST_PROXY_HOPS는 0 이상의 정수(프록시 개수)여야 합니다 (true 불가)');
  }

  const pathRaw = raw.REFRESH_COOKIE_PATH;
  const cookiePath = pathRaw === undefined || pathRaw === '' ? '/api/auth' : pathRaw;
  if (typeof cookiePath !== 'string' || !cookiePath.startsWith('/') || /[;\s]/.test(cookiePath)) {
    throw new Error('REFRESH_COOKIE_PATH는 /로 시작하는 경로여야 합니다 (예: /api/auth)');
  }

  const emailVerification = parseBool(
    raw.EMAIL_VERIFICATION_ENABLED,
    'EMAIL_VERIFICATION_ENABLED',
    true,
  );
  const mailMock = parseBool(raw.MAIL_MOCK, 'MAIL_MOCK', true);
  const smtpPort = raw.SMTP_PORT === undefined || raw.SMTP_PORT === '' ? 465 : Number(raw.SMTP_PORT);
  if (!Number.isInteger(smtpPort) || smtpPort <= 0 || smtpPort > 65535) {
    throw new Error('SMTP_PORT 값이 올바르지 않습니다 (Gmail은 465)');
  }
  const smtpUser = nonEmpty(raw.SMTP_USER);
  // 구글은 앱 비밀번호를 4자리씩 띄어 보여준다. 그대로 붙여넣어도 되게 공백을 뺀다.
  const smtpPass = nonEmpty(nonEmpty(raw.SMTP_PASS)?.replace(/\s+/g, ''));
  if (emailVerification && !mailMock && (!smtpUser || !smtpPass)) {
    throw new Error('MAIL_MOCK=false면 SMTP_USER와 SMTP_PASS가 필요합니다 (.env.example 참고)');
  }
  const cookieSecure = parseBool(raw.COOKIE_SECURE, 'COOKIE_SECURE', false);
  if (raw.NODE_ENV === 'production') {
    if (emailVerification && mailMock) {
      throw new Error('운영(NODE_ENV=production)에서는 MAIL_MOCK=true로 시작할 수 없습니다');
    }
    if (frOrigin.startsWith('https://') && !cookieSecure) {
      throw new Error(
        '운영에서 FR_ORIGIN이 https면 COOKIE_SECURE=true여야 합니다 (refresh 쿠키 Secure)',
      );
    }
  }

  return {
    DATABASE_URL: url,
    PORT: port,
    ADMIN_USERNAME: adminUsername,
    ADMIN_PASSWORD_HASH: adminPasswordHash,
    ADMIN_JWT_SECRET: adminJwtSecret,
    JWT_SECRET: jwtSecret,
    STUDENT_ID_PEPPER: pepper,
    PORTAL_AUTH_ENABLED: portalAuthEnabled,
    FR_ORIGIN: frOrigin,
    EMAIL_VERIFICATION_ENABLED: emailVerification,
    MAIL_MOCK: mailMock,
    SMTP_HOST: nonEmpty(raw.SMTP_HOST) ?? 'smtp.gmail.com',
    SMTP_PORT: smtpPort,
    SMTP_USER: smtpUser,
    SMTP_PASS: smtpPass,
    COOKIE_SECURE: cookieSecure,
    TRUST_PROXY_HOPS: hops,
    REFRESH_COOKIE_PATH: cookiePath,
  };
}
