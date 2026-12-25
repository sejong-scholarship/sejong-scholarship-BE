import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiException, type ErrorCode } from './api-exception.js';

const DEFAULT_CODES: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

// 모든 에러를 00-common.md 형식 { statusCode, code, message }로 바꾼다.
// Nest 기본 404(없는 경로)·ValidationPipe 400도 여기를 지난다.
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toBody(exception);
    res.status(status).json(body);
  }

  private toBody(exception: unknown): {
    status: number;
    body: Record<string, unknown>;
  } {
    if (exception instanceof ApiException) {
      return {
        status: exception.getStatus(),
        body: exception.getResponse() as Record<string, unknown>,
      };
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return {
        status,
        body: {
          statusCode: status,
          code: DEFAULT_CODES[status] ?? 'HTTP_ERROR',
          // JSON 파서 오류 메시지는 본문 조각(비밀번호 등)을 담을 수 있어 고정 문구로 바꾼다
          message: isBodyParseError(exception)
            ? BROKEN_JSON_MESSAGE
            : messageOf(exception),
        },
      };
    }
    // 내부 메시지(쿼리·비밀값이 섞일 수 있음)는 응답에 싣지 않고 서버 로그에만
    this.logger.error(
      exception instanceof Error
        ? (exception.stack ?? exception.message)
        : exception,
    );
    const status = HttpStatus.INTERNAL_SERVER_ERROR;
    return {
      status,
      body: {
        statusCode: status,
        code: 'INTERNAL_ERROR',
        message: '서버 오류가 발생했습니다',
      },
    };
  }
}

export const BROKEN_JSON_MESSAGE = '요청 본문이 올바른 JSON이 아닙니다';

// body-parser의 JSON 파싱 오류: cause가 SyntaxError, type이 entity.parse.failed,
// 또는 400이면서 메시지가 JSON.parse 오류 형태 (V8: "... is not valid JSON", "... in JSON at position N").
function isBodyParseError(exception: HttpException): boolean {
  if (exception.getStatus() !== 400) return false;
  const cause = exception.cause;
  if (cause instanceof SyntaxError) return true;
  if ((cause as { type?: unknown } | undefined)?.type === 'entity.parse.failed')
    return true;
  const response = exception.getResponse();
  if (
    typeof response === 'object' &&
    (response as { type?: unknown }).type === 'entity.parse.failed'
  )
    return true;
  const text = messageOf(exception);
  return (
    /is not valid JSON|in JSON at position|^Unexpected (token|end of JSON)|JSON input/i.test(
      text,
    ) && !(exception instanceof ApiException)
  );
}

function messageOf(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') return response;
  const message = (response as { message?: unknown }).message;
  if (Array.isArray(message)) return message.join('; ');
  if (typeof message === 'string') return message;
  return exception.message;
}
