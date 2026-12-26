import type { PrismaService } from '../prisma/prisma.service.js';
import {
  PUBLISHED_CACHE_TTL_MS,
  PublishedNoticesCache,
} from './published-notices.cache.js';

const row = (id: string) => ({
  id,
  currentRecord: { record: { tracks: [{ amount: 1 }] } },
});

describe('PublishedNoticesCache', () => {
  let nowMs: number;
  let findMany: ReturnType<typeof vi.fn>;
  let cache: PublishedNoticesCache;

  beforeEach(() => {
    nowMs = 1_000_000;
    findMany = vi.fn().mockImplementation(async () => [row('a')]);
    cache = new PublishedNoticesCache(
      { notice: { findMany } } as unknown as PrismaService,
      { now: () => new Date(nowMs) },
    );
  });

  // 조회 결과를 원하는 때에 끝내기 위한 손잡이
  function deferred() {
    let resolve!: (rows: unknown[]) => void;
    const promise = new Promise<unknown[]>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('동시 요청은 조회 한 번을 함께 기다린다', async () => {
    const [a, b, c] = await Promise.all([
      cache.get(),
      cache.get(),
      cache.get(),
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it('30초 동안 재사용하고 지나면 다시 조회한다', async () => {
    await cache.get();
    nowMs += PUBLISHED_CACHE_TTL_MS - 1;
    await cache.get();
    expect(findMany).toHaveBeenCalledTimes(1);
    nowMs += 1;
    await cache.get();
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('invalidate하면 바로 다시 조회한다', async () => {
    await cache.get();
    cache.invalidate();
    await cache.get();
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('조회 중에 invalidate하면 옛 결과가 캐시에 남지 않는다', async () => {
    const old = deferred();
    const fresh = deferred();
    findMany
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise);
    const first = cache.get();
    cache.invalidate();
    const second = cache.get(); // 무효화 뒤의 요청은 옛 조회를 기다리지 않는다
    fresh.resolve([row('new')]);
    expect((await second)[0].id).toBe('new');
    old.resolve([row('old')]); // 늦게 끝난 옛 조회
    expect((await first)[0].id).toBe('old');
    expect((await cache.get())[0].id).toBe('new');
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('조회 실패는 캐시하지 않는다', async () => {
    findMany.mockRejectedValueOnce(new Error('db down'));
    const results = await Promise.allSettled([cache.get(), cache.get()]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    await expect(cache.get()).resolves.toHaveLength(1);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('호출자가 캐시 값을 바꿀 수 없다', async () => {
    const rows = await cache.get();
    const tracks = (
      rows[0].currentRecord!.record as { tracks: Array<{ amount: number }> }
    ).tracks;
    expect(() => (rows as unknown[]).push(row('x'))).toThrow(TypeError);
    expect(() => (tracks[0].amount = 2)).toThrow(TypeError);
  });
});
