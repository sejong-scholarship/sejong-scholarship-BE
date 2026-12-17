export interface Env {
  DATABASE_URL: string;
  PORT: number;
  /** 관리자 API 키 (ADR-007 임시). 없거나 비면 /admin/* 전체 404. */
  ADMIN_TOKEN?: string;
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
  const adminToken =
    typeof raw.ADMIN_TOKEN === 'string' && raw.ADMIN_TOKEN !== '' ? raw.ADMIN_TOKEN : undefined;
  return { DATABASE_URL: url, PORT: port, ADMIN_TOKEN: adminToken };
}
