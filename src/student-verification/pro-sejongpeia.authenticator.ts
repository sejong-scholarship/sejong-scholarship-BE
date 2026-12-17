import { Injectable } from '@nestjs/common';
import { ErrorCode, SejongAuthClient, SejongAuthError } from 'pro-sejongpeia';
import {
  PortalAuthError,
  type PortalAuthenticator,
  type PortalProfile,
} from './portal-authenticator.js';

const REQUEST_TIMEOUT_SECONDS = 15;

// pro-sejongpeia DHC 인증(authenticateDhc = 포털 로그인 1회 + classic 고전독서 페이지의 학생 정보).
// 통합 authenticate(SIS 연락처·포털 메인 조회 포함)는 불필요한 요청과 개인정보를 늘리므로 쓰지 않는다.
// 결과에서 studentId·major·grade·status만 꺼내고 나머지(이름·이메일·전화번호 등)는 버린다.
// 라이브러리는 거부된 로그인을 재시도하지 않지만, 시간 초과 재시도는 끈다 (maxRetry 1) — 포털 계정 잠금 방지.
@Injectable()
export class ProSejongpeiaAuthenticator implements PortalAuthenticator {
  private readonly client = new SejongAuthClient({
    timeoutSeconds: REQUEST_TIMEOUT_SECONDS,
    maxRetry: 1,
    sslVerification: true,
  });

  async authenticate(
    studentId: string,
    password: string,
  ): Promise<PortalProfile> {
    try {
      const result = await this.client.authenticateDhc(studentId, password);
      return {
        studentId: result.studentId,
        major: result.major,
        grade: result.grade,
        status: result.status,
      };
    } catch (e) {
      throw classify(e);
    }
  }
}

// 라이브러리 오류는 코드만 보고 분류한다. 원본 예외(메시지·cause)는 버려서 로그·응답에 새지 않게 한다.
export function classify(e: unknown): PortalAuthError {
  if (e instanceof PortalAuthError) return e;
  if (e instanceof SejongAuthError) {
    switch (e.code) {
      case ErrorCode.AUTHENTICATION_FAILED:
      case ErrorCode.INVALID_INPUT:
        return new PortalAuthError('auth_failed', e.code);
      case ErrorCode.ACCOUNT_LOCKED:
        return new PortalAuthError('account_locked', e.code);
      case ErrorCode.ACCOUNT_UNAVAILABLE:
        return new PortalAuthError('account_unavailable', e.code);
      default:
        return new PortalAuthError('unavailable', e.code);
    }
  }
  return new PortalAuthError('unavailable', 'UNEXPECTED');
}
