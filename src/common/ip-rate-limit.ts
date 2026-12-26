import { Inject, Injectable } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { rateLimited } from './api-exception.js';
import { CLOCK, type Clock } from './clock.js';

export const IP_RATE_LIMIT = 600;
export const IP_RATE_WINDOW_MS = 60_000;
// 한 창에서 기억하는 IP 수 상한 (메모리 보호). 넘친 새 IP는 세지 않고 통과시킨다.
const MAX_TRACKED_IPS = 50_000;

/** 전체 API의 IP당 요청 제한. 고정 창 카운터라 IP마다 숫자 하나만 두고, 창이 바뀌면 모두 비운다. */
@Injectable()
export class IpRateLimit {
  private readonly counts = new Map<string, number>();
  private windowStart = 0;

  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  /** 한 번 세고, 한도를 넘었으면 false */
  hit(ip: string): boolean {
    const now = this.clock.now().getTime();
    const start = now - (now % IP_RATE_WINDOW_MS);
    if (start !== this.windowStart) {
      this.windowStart = start;
      this.counts.clear();
    }
    const count = this.counts.get(ip);
    if (count === undefined) {
      if (this.counts.size < MAX_TRACKED_IPS) this.counts.set(ip, 1);
      return true;
    }
    if (count >= IP_RATE_LIMIT) return false;
    this.counts.set(ip, count + 1);
    return true;
  }

  reset(): void {
    this.counts.clear();
  }

  // Express 미들웨어 (본문 파싱·인증 가드보다 앞). /health는 세지 않는다.
  readonly middleware = (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') return next();
    if (this.hit(req.ip ?? req.socket.remoteAddress ?? 'unknown')) {
      return next();
    }
    // 예외 필터를 거치지 않는 자리라 같은 형식을 직접 보낸다
    const error = rateLimited();
    res.status(error.getStatus()).json(error.getResponse());
  };
}
