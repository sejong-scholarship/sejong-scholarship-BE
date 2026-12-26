import { Inject, Injectable } from '@nestjs/common';
import { rateLimited } from '../common/api-exception.js';
import { CLOCK, type Clock } from '../common/clock.js';

export interface RateRule {
  /** 같은 키로 허용하는 최대 횟수 */
  limit: number;
  /** 창 길이 (ms) */
  windowMs: number;
}

// 가입·재발송: 이메일당 1분 1회, IP당 10분 10회. 로그인: 이메일+IP당 10분 10회 (auth.md).
export const MAIL_EMAIL_RULE: RateRule = { limit: 1, windowMs: 60_000 };
export const MAIL_IP_RULE: RateRule = { limit: 10, windowMs: 600_000 };
// 인증 메일(가입·재발송·학교 메일 합산): IP당 24시간 50회, 전체 24시간 400회 (mail-quota.ts)
export const MAIL_IP_DAILY_RULE: RateRule = { limit: 50, windowMs: 86_400_000 };
export const MAIL_GLOBAL_DAILY_RULE: RateRule = {
  limit: 400,
  windowMs: 86_400_000,
};
// 메일 인증 확인(AUTH-2)의 비밀번호 대입 방어: 토큰당 10분 10회, IP당 10분 50회
export const VERIFY_TOKEN_RULE: RateRule = { limit: 10, windowMs: 600_000 };
export const VERIFY_IP_RULE: RateRule = { limit: 50, windowMs: 600_000 };
// 맞춤 판정(JDG-1·2 합산): 사용자당 1분 60회
export const JUDGMENT_RULE: RateRule = { limit: 60, windowMs: 60_000 };
export const LOGIN_RULE: RateRule = { limit: 10, windowMs: 600_000 };
// 로그인: IP 단독 (이메일을 바꿔 가며 시도하는 공격 방어), 탈퇴 비밀번호 확인: 사용자당
export const LOGIN_IP_RULE: RateRule = { limit: 50, windowMs: 600_000 };
// 포털 인증(STU-1): 포털 계정 잠금 방지가 목적이라 실패도 차감한다. 사용자 5회 · 학번(해시) 3회 · IP 20회 (10분).
export const PORTAL_USER_RULE: RateRule = { limit: 5, windowMs: 600_000 };
export const PORTAL_STUDENT_RULE: RateRule = { limit: 3, windowMs: 600_000 };
export const PORTAL_IP_RULE: RateRule = { limit: 20, windowMs: 600_000 };
// 포털 계정 잠금·서버 IP 차단 방지 (이 프로세스 메모리 기준 — 재시작하면 초기화, 서버가 여러 대면 대수만큼 늘어난다)
// 학번(해시)당 실패 24시간 5회, 전체 합계 분당 20회, ACCOUNT_LOCKED 학번은 24시간 차단.
export const PORTAL_STUDENT_FAILURE_RULE: RateRule = {
  limit: 5,
  windowMs: 86_400_000,
};
export const PORTAL_GLOBAL_RULE: RateRule = { limit: 20, windowMs: 60_000 };
export const PORTAL_LOCK_RULE: RateRule = { limit: 1, windowMs: 86_400_000 };
// 관리자 로그인 실패: IP당 10분 5회, 전체 10분 50회 (실패만 기록)
export const ADMIN_LOGIN_IP_RULE: RateRule = { limit: 5, windowMs: 600_000 };
export const ADMIN_LOGIN_GLOBAL_RULE: RateRule = { limit: 50, windowMs: 600_000 };
export const DELETE_ME_RULE: RateRule = { limit: 10, windowMs: 600_000 };

// 프로세스 메모리 슬라이딩 윈도우. 서버가 여러 대가 되면 공유 저장소(Redis 등)로 바꿔야 한다.
@Injectable()
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  /** 모든 규칙을 통과할 때만 기록하고, 하나라도 넘으면 429 RATE_LIMITED. */
  consume(checks: Array<{ key: string; rule: RateRule }>): void {
    const now = this.clock.now().getTime();
    const recent = checks.map(({ key, rule }) => ({
      key,
      rule,
      times: (this.hits.get(key) ?? []).filter((t) => now - t < rule.windowMs),
    }));
    if (recent.some((c) => c.times.length >= c.rule.limit)) {
      for (const c of recent) this.store(c.key, c.times);
      throw rateLimited();
    }
    for (const c of recent) this.store(c.key, [...c.times, now]);
    if (this.hits.size > 10_000) this.prune(now);
  }

  /** 한도에 이미 도달했는지만 본다 (기록하지 않음) */
  isExhausted(key: string, rule: RateRule): boolean {
    const now = this.clock.now().getTime();
    const times = (this.hits.get(key) ?? []).filter(
      (t) => now - t < rule.windowMs,
    );
    this.store(key, times);
    return times.length >= rule.limit;
  }

  /** 검사 없이 한 번 기록한다 (실패·잠금 사건 기록용). 기록한 시각을 돌려준다 (release용). */
  record(key: string, rule: RateRule): number {
    const now = this.clock.now().getTime();
    const times = (this.hits.get(key) ?? []).filter(
      (t) => now - t < rule.windowMs,
    );
    this.store(key, [...times, now]);
    return now;
  }

  /** record로 남긴 기록 하나를 되돌린다 (미리 잡아 둔 실패 자리를 성공 시 반납). */
  release(key: string, at: number): void {
    const times = this.hits.get(key);
    if (!times) return;
    const i = times.lastIndexOf(at);
    if (i === -1) return;
    this.store(key, [...times.slice(0, i), ...times.slice(i + 1)]);
  }

  reset(): void {
    this.hits.clear();
  }

  private store(key: string, times: number[]): void {
    if (times.length === 0) this.hits.delete(key);
    else this.hits.set(key, times);
  }

  private prune(now: number): void {
    const longest = Math.max(
      MAIL_IP_RULE.windowMs,
      LOGIN_RULE.windowMs,
      PORTAL_STUDENT_FAILURE_RULE.windowMs,
    );
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= longest)) this.hits.delete(key);
    }
  }
}
