import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CLOCK, type Clock } from '../common/clock.js';
import type { Env } from '../config/env.validation.js';
import {
  MAIL_GLOBAL_DAILY_RULE,
  MAIL_IP_DAILY_RULE,
  MAIL_IP_RULE,
  RateLimiter,
  type RateRule,
} from './rate-limiter.js';

const GLOBAL_KEY = 'mail:global-day';
const WARN_INTERVAL_MS = 60 * 60_000;

/** 인증 메일 요청(AUTH-1·AUTH-3·STU-2) 공통 제한. 계정 상태를 보기 전에 요청 단위로 센다. */
@Injectable()
export class MailQuota {
  private readonly logger = new Logger(MailQuota.name);
  private warnedAt = -Infinity;

  constructor(
    private readonly limiter: RateLimiter,
    private readonly config: ConfigService<Env, true>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** checks: 요청별 제한(이메일·사용자). IP·전체 제한은 여기서 더한다. */
  consume(ip: string, checks: Array<{ key: string; rule: RateRule }>): void {
    // 메일 인증을 끄면 보내는 메일이 없으므로 전체 상한은 두지 않는다
    const sends = this.config.get('EMAIL_VERIFICATION_ENABLED', {
      infer: true,
    });
    try {
      this.limiter.consume([
        ...checks,
        { key: `mail:ip:${ip}`, rule: MAIL_IP_RULE },
        { key: `mail:ip-day:${ip}`, rule: MAIL_IP_DAILY_RULE },
        ...(sends ? [{ key: GLOBAL_KEY, rule: MAIL_GLOBAL_DAILY_RULE }] : []),
      ]);
    } finally {
      if (sends) this.warnIfExhausted();
    }
  }

  private warnIfExhausted(): void {
    if (!this.limiter.isExhausted(GLOBAL_KEY, MAIL_GLOBAL_DAILY_RULE)) return;
    const now = this.clock.now().getTime();
    if (now - this.warnedAt < WARN_INTERVAL_MS) return;
    this.warnedAt = now;
    this.logger.warn(
      `인증 메일 전체 상한(24시간 ${MAIL_GLOBAL_DAILY_RULE.limit}회)에 닿았습니다`,
    );
  }
}
