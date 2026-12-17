import { ApiException } from '../common/api-exception.js';
import {
  PortalAuthError,
  type PortalAuthenticator,
  type PortalProfile,
} from './portal-authenticator.js';
import { enrollmentOf } from './portal-mapping.js';

export const PORTAL_TIMEOUT_MS = 15_000;

export interface PortalVerified {
  /** 포털이 돌려준 학번 (공백·대소문자 정규화). 입력과 같음이 확인된 값 — 해시는 이 값으로 */
  studentId: string;
  profile: PortalProfile;
  /** 재학 → enrolled, 휴학 → on_leave */
  enrollment: 'enrolled' | 'on_leave';
}

// 포털 로그인 1회 + 결과 판정. 실패는 ApiException으로 분류한다.
//   인증 실패 400 PORTAL_AUTH_FAILED · 재학·휴학 아님 403 NOT_ENROLLED · 장애·시간 초과·예상 못 한 응답 503 PORTAL_UNAVAILABLE
// 비밀번호는 authenticator.authenticate 호출에만 넘기고, 이 함수는 어디에도 기록하지 않는다.
export async function verifyWithPortal(
  authenticator: PortalAuthenticator,
  studentId: string,
  password: string,
  timeoutMs = PORTAL_TIMEOUT_MS,
): Promise<PortalVerified> {
  let profile: PortalProfile;
  try {
    profile = await withTimeout(
      authenticator.authenticate(studentId, password),
      timeoutMs,
    );
  } catch (e) {
    throw toApiException(e);
  }
  if (typeof profile?.status !== 'string' || typeof profile.major !== 'string')
    throw unavailable();
  // 입력 학번과 포털이 돌려준 학번이 다르면 거부 (다른 사람 계정으로 다른 학번을 인증하는 것 방지)
  const portalStudentId =
    typeof profile.studentId === 'string' ? normalizeId(profile.studentId) : '';
  if (portalStudentId === '' || portalStudentId !== normalizeId(studentId)) {
    throw authFailed();
  }
  const enrollment = enrollmentOf(profile.status);
  if (enrollment === 'unknown') throw unavailable();
  if (enrollment === 'not_enrolled') {
    throw new ApiException(
      403,
      'NOT_ENROLLED',
      '재학 또는 휴학 상태가 아니라 인증할 수 없습니다',
    );
  }
  return { profile, enrollment, studentId: portalStudentId };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new PortalAuthError('unavailable', 'TIMEOUT')),
      ms,
    );
  });
  // 시간 초과 뒤 늦게 실패하는 원래 약속이 미처리 거부가 되지 않게 한다
  promise.catch(() => undefined);
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function toApiException(e: unknown): ApiException {
  if (e instanceof PortalAuthError) {
    if (e.kind === 'auth_failed') return authFailed(e);
    if (e.kind === 'account_locked') {
      return new ApiException(
        403,
        'PORTAL_ACCOUNT_LOCKED',
        '포털 계정이 잠겼습니다 — 포털에서 비밀번호를 재설정하세요',
        {},
        e,
      );
    }
    if (e.kind === 'account_unavailable') {
      return new ApiException(
        403,
        'NOT_ENROLLED',
        '포털 계정을 사용할 수 없어 인증할 수 없습니다',
        {},
        e,
      );
    }
    return unavailable(e);
  }
  return unavailable();
}

const normalizeId = (id: string): string =>
  id.replace(/\s+/g, '').toLowerCase();

// cause에는 PortalAuthError(kind·라이브러리 오류 코드만, 비밀 없음)만 싣는다. 응답에는 나가지 않는다.
function authFailed(cause?: PortalAuthError): ApiException {
  return new ApiException(
    400,
    'PORTAL_AUTH_FAILED',
    '포털 로그인에 실패했습니다. 학번과 비밀번호를 확인해 주세요 (여러 번 틀리면 포털 계정이 잠길 수 있습니다)',
    {},
    cause,
  );
}

function unavailable(cause?: PortalAuthError): ApiException {
  return new ApiException(
    503,
    'PORTAL_UNAVAILABLE',
    '포털 인증을 사용할 수 없습니다. 학교 메일 인증을 이용해 주세요',
    {},
    cause,
  );
}
