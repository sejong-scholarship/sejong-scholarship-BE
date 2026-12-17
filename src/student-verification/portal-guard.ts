import { Inject, Injectable } from '@nestjs/common';
import {
  PORTAL_GLOBAL_RULE,
  PORTAL_IP_RULE,
  PORTAL_LOCK_RULE,
  PORTAL_STUDENT_FAILURE_RULE,
  PORTAL_STUDENT_RULE,
  PORTAL_USER_RULE,
  RateLimiter,
} from '../auth/rate-limiter.js';
import { ApiException } from '../common/api-exception.js';
import { CLOCK, type Clock } from '../common/clock.js';

export type PortalOutcome =
  | 'success'
  /** 학번·비밀번호 틀림 (학번 불일치 포함) */
  | 'auth_failed'
  /** 포털이 ACCOUNT_LOCKED를 돌려줌 */
  | 'locked'
  /** 포털 장애·시간 초과 (PORTAL_UNAVAILABLE) */
  | 'unavailable'
  /** 로그인은 됐으나 재학 아님 등 */
  | 'other';

export const BREAKER_THRESHOLD = 5;
export const BREAKER_OPEN_MS = 5 * 60_000;

// 포털 계정 잠금과 서버 IP 차단을 막는 보호 장치 (PRD-008). 모두 프로세스 메모리 기준이다:
//   서버를 재시작하면 초기화되고, 서버가 여러 대면 한도가 대수만큼 늘어난다 → 여러 대가 되면 공유 저장소(Redis 등)로 옮긴다.
// 학번은 해시로만 키로 쓴다.
@Injectable()
export class PortalGuard {
  private consecutiveUnavailable = 0;
  private openUntil = 0;

  constructor(
    private readonly limiter: RateLimiter,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** 테스트용: 서킷 브레이커 상태 초기화 (한도·잠금 기록은 RateLimiter.reset) */
  reset(): void {
    this.consecutiveUnavailable = 0;
    this.openUntil = 0;
  }

  /** 포털을 부르기 전에 호출. 막아야 하면 ApiException을 던진다 (포털 요청은 하지 않는다). */
  beforeCall(studentIdHash: string, userId: string, ip: string): void {
    const now = this.clock.now().getTime();
    if (this.openUntil > 0) {
      if (now < this.openUntil) {
        throw new ApiException(
          503,
          'PORTAL_UNAVAILABLE',
          '포털 인증을 사용할 수 없습니다. 학교 메일 인증을 이용해 주세요',
        );
      }
      // 반쯤 열림: 한 번 더 실패하면 곧바로 다시 닫는다
      this.openUntil = 0;
      this.consecutiveUnavailable = BREAKER_THRESHOLD - 1;
    }
    if (this.limiter.isExhausted(lockKey(studentIdHash), PORTAL_LOCK_RULE)) {
      throw new ApiException(
        403,
        'PORTAL_ACCOUNT_LOCKED',
        '포털 계정이 잠겼습니다 — 포털에서 비밀번호를 재설정하세요',
      );
    }
    if (
      this.limiter.isExhausted(
        failKey(studentIdHash),
        PORTAL_STUDENT_FAILURE_RULE,
      )
    ) {
      throw new ApiException(
        429,
        'RATE_LIMITED',
        '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요',
      );
    }
    // 포털을 부르기 전에 차감한다 (실패해도 돌려주지 않음)
    this.limiter.consume([
      { key: `stu:portal:user:${userId}`, rule: PORTAL_USER_RULE },
      { key: `stu:portal:id:${studentIdHash}`, rule: PORTAL_STUDENT_RULE },
      { key: `stu:portal:ip:${ip}`, rule: PORTAL_IP_RULE },
      { key: 'stu:portal:all', rule: PORTAL_GLOBAL_RULE },
    ]);
  }

  /** 포털 호출 결과를 기록 (실패 횟수·잠금·서킷 브레이커). */
  afterCall(studentIdHash: string, outcome: PortalOutcome): void {
    if (outcome === 'unavailable') {
      this.consecutiveUnavailable++;
      if (this.consecutiveUnavailable >= BREAKER_THRESHOLD) {
        this.openUntil = this.clock.now().getTime() + BREAKER_OPEN_MS;
      }
    } else {
      this.consecutiveUnavailable = 0;
    }
    if (outcome === 'auth_failed') {
      this.limiter.record(failKey(studentIdHash), PORTAL_STUDENT_FAILURE_RULE);
    } else if (outcome === 'locked') {
      this.limiter.record(lockKey(studentIdHash), PORTAL_LOCK_RULE);
    }
  }
}

const failKey = (hash: string) => `stu:portal:fail:${hash}`;
const lockKey = (hash: string) => `stu:portal:lock:${hash}`;
