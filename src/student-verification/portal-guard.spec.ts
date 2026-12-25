import { RateLimiter } from '../auth/rate-limiter.js';
import { ApiException } from '../common/api-exception.js';
import { PortalGuard } from './portal-guard.js';

const HOUR = 3_600_000;

describe('PortalGuard (포털 계정 잠금·서버 IP 차단 방지)', () => {
  let nowMs: number;
  let guard: PortalGuard;
  const clock = { now: () => new Date(nowMs) };
  let seq: number;

  // 사용자·IP를 매번 바꿔 사용자·IP 제한에는 걸리지 않게 한다 (학번 제한만 보려고)
  const call = (hash = 'h1') => {
    seq++;
    guard.beforeCall(
      hash,
      `u${seq}`,
      `10.0.${Math.floor(seq / 250)}.${seq % 250}`,
    );
  };
  const expectApi = (fn: () => void, status: number, code: string) => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(ApiException);
      expect((e as ApiException).getStatus()).toBe(status);
      expect((e as ApiException).code).toBe(code);
      return;
    }
    expect.unreachable();
  };

  beforeEach(() => {
    nowMs = 10_000_000;
    seq = 0;
    guard = new PortalGuard(new RateLimiter(clock), clock);
  });

  describe('학번(해시)당 실패 24시간 5회', () => {
    it('실패 5회 뒤 같은 학번은 429, 다른 학번은 통과', () => {
      for (let i = 0; i < 5; i++) {
        call();
        guard.afterCall('h1', 'auth_failed');
        nowMs += 60_000 * 11; // 10분 학번 제한(3회)에 걸리지 않게 간격을 둔다
      }
      expectApi(() => call(), 429, 'RATE_LIMITED');
      expect(() => call('h2')).not.toThrow();
    });

    it('성공·장애는 실패로 세지 않는다', () => {
      for (let i = 0; i < 8; i++) {
        call();
        guard.afterCall('h1', i % 2 ? 'success' : 'unavailable');
        nowMs += 60_000 * 11;
      }
      expect(() => call()).not.toThrow();
    });

    it('24시간이 지나면 풀린다', () => {
      for (let i = 0; i < 5; i++) {
        call();
        guard.afterCall('h1', 'auth_failed');
        nowMs += 60_000 * 11;
      }
      nowMs += 24 * HOUR;
      expect(() => call()).not.toThrow();
    });
  });

  describe('ACCOUNT_LOCKED 학번은 24시간 막는다', () => {
    it('잠금 응답 뒤 같은 학번은 403 PORTAL_ACCOUNT_LOCKED (포털 호출 전에 거부)', () => {
      call();
      guard.afterCall('h1', 'locked');
      expectApi(() => call(), 403, 'PORTAL_ACCOUNT_LOCKED');
      nowMs += 23 * HOUR;
      expectApi(() => call(), 403, 'PORTAL_ACCOUNT_LOCKED');
      expect(() => call('h2')).not.toThrow();
    });

    it('24시간 뒤 다시 허용', () => {
      call();
      guard.afterCall('h1', 'locked');
      nowMs += 24 * HOUR;
      expect(() => call()).not.toThrow();
    });
  });

  describe('전체 합계 제한: 분당 20회', () => {
    it('21번째 요청은 429, 1분 뒤 다시 통과', () => {
      for (let i = 0; i < 20; i++) call(`h${i}`);
      expectApi(() => call('h99'), 429, 'RATE_LIMITED');
      nowMs += 60_000;
      expect(() => call('h99')).not.toThrow();
    });
  });

  describe('서킷 브레이커: 연속 PORTAL_UNAVAILABLE 5회 → 5분', () => {
    const fail = () => {
      call(`h${seq}`);
      guard.afterCall(`h${seq}`, 'unavailable');
    };

    it('5회 연속 장애 뒤 5분간 즉시 503, 이후 다시 시도', () => {
      for (let i = 0; i < 5; i++) fail();
      expectApi(() => call('hx'), 503, 'PORTAL_UNAVAILABLE');
      nowMs += 4 * 60_000;
      expectApi(() => call('hx'), 503, 'PORTAL_UNAVAILABLE');
      nowMs += 60_000;
      expect(() => call('hx')).not.toThrow();
    });

    it('중간에 성공이 끼면 연속 횟수가 초기화된다', () => {
      for (let i = 0; i < 4; i++) fail();
      call('ok');
      guard.afterCall('ok', 'success');
      for (let i = 0; i < 4; i++) fail();
      expect(() => call('hx')).not.toThrow();
    });

    it('재개 직후 한 번 더 실패하면 곧바로 다시 닫힌다', () => {
      for (let i = 0; i < 5; i++) fail();
      nowMs += 5 * 60_000;
      fail();
      expectApi(() => call('hy'), 503, 'PORTAL_UNAVAILABLE');
    });

    it('차단 중 요청은 전체 합계 한도를 쓰지 않는다', () => {
      for (let i = 0; i < 5; i++) fail();
      for (let i = 0; i < 30; i++) {
        expectApi(() => call(`z${i}`), 503, 'PORTAL_UNAVAILABLE');
      }
      nowMs += 5 * 60_000;
      expect(() => call('hz')).not.toThrow();
    });
  });
});
