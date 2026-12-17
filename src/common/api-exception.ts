import { HttpException } from '@nestjs/common';

// 00-common.md 에러 코드. 새 코드는 docs tech/api/00-common.md 표에 먼저 추가한다.
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'RUN_IN_PROGRESS'
  | 'RUN_FINISHED'
  | 'CONFLICT'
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
  ) {
    super({ statusCode: status, code, message, ...extra }, status);
  }
}
