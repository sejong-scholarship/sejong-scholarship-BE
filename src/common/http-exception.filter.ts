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
          message: messageOf(exception),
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

function messageOf(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') return response;
  const message = (response as { message?: unknown }).message;
  if (Array.isArray(message)) return message.join('; ');
  if (typeof message === 'string') return message;
  return exception.message;
}
