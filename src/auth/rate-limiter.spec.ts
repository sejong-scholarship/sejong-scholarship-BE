import { ApiException } from '../common/api-exception.js';
import { RateLimiter } from './rate-limiter.js';

describe('RateLimiter', () => {
  let nowMs: number;
  let limiter: RateLimiter;
  const rule = { limit: 2, windowMs: 1000 };

  beforeEach(() => {
    nowMs = 1_000_000;
    limiter = new RateLimiter({ now: () => new Date(nowMs) });
  });

  it('한도까지 통과, 넘으면 429 RATE_LIMITED', () => {
    limiter.consume([{ key: 'a', rule }]);
    limiter.consume([{ key: 'a', rule }]);
    try {
      limiter.consume([{ key: 'a', rule }]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiException);
      expect((e as ApiException).getStatus()).toBe(429);
      expect((e as ApiException).code).toBe('RATE_LIMITED');
    }
  });

  it('창이 지나면 다시 통과', () => {
    limiter.consume([{ key: 'a', rule }]);
    limiter.consume([{ key: 'a', rule }]);
    nowMs += 1000;
    expect(() => limiter.consume([{ key: 'a', rule }])).not.toThrow();
  });

  it('키가 다르면 따로 센다', () => {
    limiter.consume([{ key: 'a', rule }]);
    limiter.consume([{ key: 'a', rule }]);
    expect(() => limiter.consume([{ key: 'b', rule }])).not.toThrow();
  });

  it('여러 규칙 중 하나라도 넘으면 어느 쪽도 기록하지 않는다', () => {
    const strict = { limit: 1, windowMs: 1000 };
    limiter.consume([{ key: 'email', rule: strict }]);
    expect(() =>
      limiter.consume([
        { key: 'ip', rule },
        { key: 'email', rule: strict },
      ]),
    ).toThrow(ApiException);
    // ip 키는 기록되지 않았으므로 두 번 더 쓸 수 있다
    limiter.consume([{ key: 'ip', rule }]);
    limiter.consume([{ key: 'ip', rule }]);
    expect(() => limiter.consume([{ key: 'ip', rule }])).toThrow(ApiException);
  });

  it('reset은 모두 비운다', () => {
    limiter.consume([{ key: 'a', rule }]);
    limiter.consume([{ key: 'a', rule }]);
    limiter.reset();
    expect(() => limiter.consume([{ key: 'a', rule }])).not.toThrow();
  });

  it('release는 record로 남긴 기록 하나만 되돌린다', () => {
    const first = limiter.record('a', rule);
    nowMs += 1;
    const second = limiter.record('a', rule);
    expect(limiter.isExhausted('a', rule)).toBe(true);
    limiter.release('a', second);
    expect(limiter.isExhausted('a', rule)).toBe(false);
    limiter.release('a', second); // 이미 되돌린 기록은 무시
    limiter.record('a', rule);
    expect(limiter.isExhausted('a', rule)).toBe(true);
    limiter.release('a', first);
    expect(limiter.isExhausted('a', rule)).toBe(false);
  });
});
