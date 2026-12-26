import {
  IP_RATE_LIMIT,
  IP_RATE_WINDOW_MS,
  IpRateLimit,
} from './ip-rate-limit.js';

describe('IpRateLimit', () => {
  let nowMs: number;
  let limit: IpRateLimit;
  const fill = (ip: string) => {
    for (let i = 0; i < IP_RATE_LIMIT; i++) expect(limit.hit(ip)).toBe(true);
  };

  beforeEach(() => {
    nowMs = IP_RATE_WINDOW_MS * 100;
    limit = new IpRateLimit({ now: () => new Date(nowMs) });
  });

  it('1분에 IP당 600회까지, IP별로 따로 센다', () => {
    fill('1.1.1.1');
    expect(limit.hit('1.1.1.1')).toBe(false);
    expect(limit.hit('2.2.2.2')).toBe(true);
  });

  it('다음 창에서는 다시 통과', () => {
    fill('1.1.1.1');
    nowMs += IP_RATE_WINDOW_MS - 1;
    expect(limit.hit('1.1.1.1')).toBe(false);
    nowMs += 1;
    expect(limit.hit('1.1.1.1')).toBe(true);
  });
});
