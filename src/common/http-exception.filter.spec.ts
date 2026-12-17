import {
  type ArgumentsHost,
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ApiException } from './api-exception.js';
import { HttpExceptionFilter } from './http-exception.filter.js';

function run(exception: unknown) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
  const host = {
    switchToHttp: () => ({ getResponse: () => res }),
  } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  return {
    status: res.status.mock.calls[0][0],
    body: res.json.mock.calls[0][0],
  };
}

describe('HttpExceptionFilter', () => {
  it('ValidationPipe 400 → VALIDATION_FAILED, 메시지 합침', () => {
    const out = run(new BadRequestException(['a must be x', 'b must be y']));
    expect(out).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'a must be x; b must be y',
      },
    });
  });

  it('기본 404 → NOT_FOUND', () => {
    const out = run(new NotFoundException('Cannot GET /nope'));
    expect(out.body).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Cannot GET /nope',
    });
  });

  it('ApiException은 code와 추가 필드를 그대로', () => {
    const out = run(
      new ApiException(409, 'RUN_IN_PROGRESS', '이미', { run: { id: 'x' } }),
    );
    expect(out).toEqual({
      status: 409,
      body: {
        statusCode: 409,
        code: 'RUN_IN_PROGRESS',
        message: '이미',
        run: { id: 'x' },
      },
    });
  });

  it('code 없는 409 → CONFLICT', () => {
    expect(run(new ConflictException('x')).body.code).toBe('CONFLICT');
  });

  it('알 수 없는 오류 → 500 INTERNAL_ERROR, 내부 메시지는 응답 대신 로그로', () => {
    const logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const out = run(new Error('db password is hunter2'));
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
    expect(out).toEqual({
      status: 500,
      body: {
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: '서버 오류가 발생했습니다',
      },
    });
  });

  describe('깨진 JSON 본문 오류 (본문 조각 비노출)', () => {
    const FIXED = '요청 본문이 올바른 JSON이 아닙니다';
    it.each([
      [
        'cause가 SyntaxError',
        new BadRequestException(
          new SyntaxError(
            `Unexpected token 'L', ..."password":Leak"... is not valid JSON`,
          ),
        ),
      ],
      [
        '메시지가 V8 JSON 오류 형태',
        new BadRequestException(
          `Unexpected token 'p', "password=L"... is not valid JSON`,
        ),
      ],
      [
        '위치형 메시지',
        new BadRequestException(
          `Expected ',' or '}' after property value in JSON at position 8`,
        ),
      ],
      [
        'type이 entity.parse.failed',
        new BadRequestException('x', {
          cause: Object.assign(new Error('secretfragment'), {
            type: 'entity.parse.failed',
          }),
        }),
      ],
    ])('%s → 고정 문구', (_name, ex) => {
      const out = run(ex);
      expect(out.status).toBe(400);
      expect(out.body.message).toBe(FIXED);
      expect(JSON.stringify(out.body)).not.toMatch(
        /Leak|password=|secretfragment/,
      );
    });

    it('일반 검증 오류 메시지는 그대로', () => {
      expect(
        run(new BadRequestException('studentId는 숫자여야 합니다')).body
          .message,
      ).toBe('studentId는 숫자여야 합니다');
    });
  });
});
