import { HttpException } from '@nestjs/common';

// 00-common.md 에러 코드. 새 코드는 docs tech/api/00-common.md 표에 먼저 추가한다.
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'RUN_IN_PROGRESS'
  | 'RUN_FINISHED'
  | 'STRUCTURING_RUN_ACTIVE'
  | 'INVALID_STATUS'
  | 'ESTIMATE_NOT_ALLOWED'
  | 'ESTIMATE_STALE'
  | 'CONFLICT'
  | 'PROFILE_NOT_FOUND'
  | 'NO_RECORD'
  | 'TOKEN_INVALID'
  | 'PASSWORD_MISMATCH'
  | 'FILE_REJECTED'
  | 'SENSITIVE_FIELD_REJECTED'
  | 'INVALID_CREDENTIALS'
  | 'REFRESH_INVALID'
  | 'EMAIL_NOT_VERIFIED'
  | 'STUDENT_NOT_VERIFIED'
  | 'NOT_ENROLLED'
  | 'PORTAL_AUTH_FAILED'
  | 'PORTAL_ACCOUNT_LOCKED'
  | 'STUDENT_ID_IN_USE'
  | 'SJU_EMAIL_IN_USE'
  | 'PORTAL_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INTERNAL_ERROR'
  | 'HTTP_ERROR';

// 응답 본문: { statusCode, code, message, ...extra }
export class ApiException extends HttpException {
  constructor(
    status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {},
    // 서버 로그용 원인 (응답에는 실리지 않는다)
    cause?: unknown,
  ) {
    super(
      { statusCode: status, code, message, ...extra },
      status,
      cause === undefined ? undefined : { cause },
    );
  }
}

export function rateLimited(): ApiException {
  return new ApiException(
    429,
    'RATE_LIMITED',
    '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요',
  );
}
