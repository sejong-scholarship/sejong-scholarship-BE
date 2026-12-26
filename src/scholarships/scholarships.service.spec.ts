import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  PublishedNoticesCache,
  PublishedRow,
} from '../published/published-notices.cache.js';
import { ScholarshipsService } from './scholarships.service.js';

describe('ScholarshipsService.list', () => {
  let reads: number;
  const row = (id: string, end: string) =>
    ({
      id,
      title: id,
      organization: null,
      url: null,
      postedAt: null,
      currentRecord: {
        record: {
          get schedule() {
            reads++;
            return [{ end, is_deadline: true }];
          },
        },
      },
    }) as unknown as PublishedRow;
  const query = {
    page: 1,
    limit: 20,
    deadline: 'open',
    sort: 'deadline',
  } as const;

  it('같은 공고 배열이면 요약을 다시 계산하지 않고, 마감은 요청 시각으로 거른다', async () => {
    reads = 0;
    let now = new Date('2026-12-01T00:00:00Z');
    let rows: readonly PublishedRow[] = [
      row('late', '2026-12-31'),
      row('early', '2026-12-10'),
    ];
    const service = new ScholarshipsService(
      {} as PrismaService,
      { get: () => Promise.resolve(rows) } as unknown as PublishedNoticesCache,
      { now: () => now },
    );
    const ids = async () => (await service.list(query)).items.map((i) => i.id);

    expect(await ids()).toEqual(['early', 'late']);
    expect(await ids()).toEqual(['early', 'late']);
    expect(reads).toBe(2); // 공고마다 한 번
    now = new Date('2026-12-20T00:00:00Z');
    expect(await ids()).toEqual(['late']);
    rows = [row('new', '2026-12-31')]; // 캐시가 새로 읽은 배열
    expect(await ids()).toEqual(['new']);
  });
});
