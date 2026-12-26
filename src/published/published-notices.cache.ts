import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const PUBLISHED_CACHE_TTL_MS = 30_000;

// status = published 이고 current_record_id 가 있는 공고만 학생에게 나간다.
export const PUBLISHED = {
  status: 'published',
  currentRecordId: { not: null },
} as const;

// 목록(SCH-1·JDG-1)에 필요한 컬럼만 (본문·첨부는 상세에서만)
const SELECT = {
  id: true,
  title: true,
  organization: true,
  url: true,
  postedAt: true,
  currentRecord: { select: { record: true } },
} satisfies Prisma.NoticeSelect;
export type PublishedRow = Prisma.NoticeGetPayload<{ select: typeof SELECT }>;

/**
 * 게시 공고 전체를 30초 동안 메모리에 둔다 (최근 게시일순).
 * 수집·구조화 워커는 DB에 직접 쓰므로 그 변경은 최대 30초 뒤에 보인다. 관리자 API는 invalidate를 부른다.
 * 돌려주는 값은 모든 요청이 같이 쓰므로 얼려 둔다.
 */
@Injectable()
export class PublishedNoticesCache {
  private entry?: { rows: readonly PublishedRow[]; expiresAt: number };
  private loading?: Promise<readonly PublishedRow[]>;
  // invalidate마다 올린다. 그 전에 시작한 조회의 결과는 캐시에 넣지 않는다.
  private generation = 0;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  get(): Promise<readonly PublishedRow[]> {
    const now = this.clock.now().getTime();
    if (this.entry && now < this.entry.expiresAt) {
      return Promise.resolve(this.entry.rows);
    }
    if (this.loading) return this.loading;
    this.entry = undefined;
    const loading = this.load(now, this.generation).finally(() => {
      if (this.loading === loading) this.loading = undefined;
    });
    this.loading = loading;
    return loading;
  }

  invalidate(): void {
    this.generation++;
    this.entry = undefined;
    this.loading = undefined;
  }

  private async load(
    startedAt: number,
    generation: number,
  ): Promise<readonly PublishedRow[]> {
    const rows = deepFreeze(
      (await this.prisma.notice.findMany({
        where: PUBLISHED,
        select: SELECT,
        orderBy: [{ postedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      })) as PublishedRow[],
    );
    if (generation === this.generation) {
      this.entry = { rows, expiresAt: startedAt + PUBLISHED_CACHE_TTL_MS };
    }
    return rows;
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}
