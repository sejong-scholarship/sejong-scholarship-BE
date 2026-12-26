import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation.js';
import { MailQuota } from './mail-quota.js';
import { RateLimiter } from './rate-limiter.js';

const DAY = 24 * 60 * 60_000;

describe('MailQuota', () => {
  let nowMs: number;
  const clock = { now: () => new Date(nowMs) };
  const quota = (enabled = true) =>
    new MailQuota(
      new RateLimiter(clock),
      { get: () => enabled } as unknown as ConfigService<Env, true>,
      clock,
    );
  // IP당 10분 10회 제한에 걸리지 않게 IP 하나가 쓰는 횟수를 정해 돌린다
  const spread = (q: MailQuota, count: number, from = 0) => {
    for (let i = from; i < from + count; i++) q.consume(`ip${i % 100}`, []);
  };

  beforeEach(() => {
    nowMs = 1_000_000;
  });

  it('IP당 24시간 50회, 24시간이 지나면 다시', () => {
    const q = quota();
    for (let i = 0; i < 50; i++) {
      nowMs += 60_000;
      q.consume('a', []);
    }
    nowMs += 600_000;
    expect(() => q.consume('a', [])).toThrow('요청이 너무 잦습니다');
    expect(() => q.consume('b', [])).not.toThrow();
    nowMs += DAY;
    expect(() => q.consume('a', [])).not.toThrow();
  });

  it('전체 24시간 400회, 넘으면 429이고 warn은 한 번만 (IP·주소 없이)', () => {
    const q = quota();
    const warn = vi
      .spyOn(q['logger'], 'warn')
      .mockImplementation(() => undefined);
    spread(q, 399);
    expect(warn).not.toHaveBeenCalled();
    spread(q, 1, 399);
    expect(warn).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 20; i++) {
      expect(() => q.consume(`new${i}`, [])).toThrow('요청이 너무 잦습니다');
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).not.toMatch(/ip\d|@/);
    nowMs += DAY;
    expect(() => q.consume('new', [])).not.toThrow();
  });

  it('메일 인증을 끄면 전체 상한이 없다 (IP 상한은 그대로)', () => {
    const q = quota(false);
    expect(() => spread(q, 500)).not.toThrow();
    for (let i = 0; i < 10; i++) q.consume('a', []);
    expect(() => q.consume('a', [])).toThrow('요청이 너무 잦습니다');
  });
});
