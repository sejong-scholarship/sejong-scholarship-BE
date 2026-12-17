export const PORTAL_AUTHENTICATOR = Symbol('PORTAL_AUTHENTICATOR');

// 포털이 돌려주는 값 중 우리가 쓰는 것만. 이름·연락처 등은 어댑터에서 버린다 (저장·전달 금지, PRD-008).
export interface PortalProfile {
  /** 포털이 돌려준 학번. 입력 학번과 같은지 확인하고 해시 입력으로 쓴다 (저장하지 않음) */
  studentId: string;
  /** 포털 학과명 (예: 컴퓨터공학과) */
  major: string;
  /** 포털 학년 문자열 (예: 3학년). 없으면 빈 문자열 */
  grade: string;
  /** 포털 학적 상태 (예: 재학, 휴학, 졸업). 없으면 빈 문자열 */
  status: string;
}

export type PortalFailureKind =
  /** 학번·비밀번호 틀림, 입력 형식 오류 */
  | 'auth_failed'
  /** 포털 계정 잠김 (ACCOUNT_LOCKED). 포털에서 비밀번호 재설정이 필요 */
  | 'account_locked'
  /** 계정 이용 기간 만료·차단 (재학생 아님) */
  | 'account_unavailable'
  /** 네트워크 장애, 시간 초과, 예상 못 한 응답 */
  | 'unavailable';

// 메시지·원인에 학번·비밀번호를 담지 않는다 (kind·라이브러리 오류 코드만).
export class PortalAuthError extends Error {
  constructor(
    readonly kind: PortalFailureKind,
    readonly detail: string = kind,
  ) {
    super(`portal ${kind}: ${detail}`);
    this.name = 'PortalAuthError';
  }
}

// 포털 로그인 어댑터. 구현은 pro-sejongpeia(비공식)를 감싼다. 테스트는 가짜 구현으로 바꾼다.
export interface PortalAuthenticator {
  /** 실패하면 PortalAuthError. 비밀번호는 이 호출 안에서만 쓰고 보관·출력하지 않는다. */
  authenticate(studentId: string, password: string): Promise<PortalProfile>;
}
