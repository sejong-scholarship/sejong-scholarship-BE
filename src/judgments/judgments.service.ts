import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JUDGMENT_RULE, RateLimiter } from '../auth/rate-limiter.js';
import { ApiException } from '../common/api-exception.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { isUuid } from '../common/pagination.js';
import {
  judgeRecord,
  summarizeJudgment,
  loadDepartments,
  type DepartmentIndex,
  type Judgment,
  type ProfileInput,
  type PublishedRecord,
  type RecordInput,
} from '../matching/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PUBLISHED,
  PublishedNoticesCache,
} from '../published/published-notices.cache.js';
import type { JudgmentListDto } from './judgments.dto.js';

// 판정에는 id 와 레코드 JSON 만 필요하다 (본문·첨부 텍스트는 읽지 않는다).
const SELECT = {
  id: true,
  title: true,
  currentRecord: { select: { record: true } },
} satisfies Prisma.NoticeSelect;
type Row = Prisma.NoticeGetPayload<{ select: typeof SELECT }>;

@Injectable()
export class JudgmentsService {
  private readonly logger = new Logger(JudgmentsService.name);
  private readonly departments: DepartmentIndex = loadDepartments();

  constructor(
    private readonly prisma: PrismaService,
    private readonly published: PublishedNoticesCache,
    private readonly limiter: RateLimiter,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(userId: string): Promise<JudgmentListDto> {
    this.limit(userId);
    const { profile, updatedAt } = await this.loadProfile(userId);
    const rows = await this.published.get();
    const now = this.clock.now();
    // 게시 공고 전체를 이미 읽었으므로 이미 받는 장학금 레코드는 그 맵에서 찾는다 (추가 쿼리 없음)
    const lookup = this.lookupOf(rows);
    return {
      profileUpdatedAt: updatedAt.toISOString(),
      items: rows.map((row) =>
        summarizeJudgment(this.judge(row, profile, now, lookup)),
      ),
    };
  }

  async get(userId: string, scholarshipId: string): Promise<Judgment> {
    this.limit(userId);
    const { profile } = await this.loadProfile(userId);
    const row = isUuid(scholarshipId)
      ? ((await this.prisma.notice.findFirst({
          where: { id: scholarshipId, ...PUBLISHED },
          select: SELECT,
        })) as Row | null)
      : null;
    if (!row)
      throw new ApiException(404, 'NOT_FOUND', '공고를 찾을 수 없습니다');
    // 이미 받는 장학금의 게시 레코드는 한 번에 조회한다 (N+1 금지)
    const ids = [
      ...new Set(
        (profile.receipts ?? [])
          .map((r) => r.scholarship_id)
          .filter((id): id is string => !!id && isUuid(id)),
      ),
    ];
    const existing =
      ids.length > 0
        ? ((await this.prisma.notice.findMany({
            where: { id: { in: ids }, ...PUBLISHED },
            select: SELECT,
          })) as Row[])
        : [];
    return this.judge(row, profile, this.clock.now(), this.lookupOf(existing));
  }

  private limit(userId: string): void {
    this.limiter.consume([{ key: `jdg:user:${userId}`, rule: JUDGMENT_RULE }]);
  }

  private lookupOf(
    rows: readonly Row[],
  ): (id: string) => PublishedRecord | undefined {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return (id) => {
      const r = byId.get(id);
      const record = r?.currentRecord?.record as RecordInput | undefined;
      return r && record ? { record, title: r.title } : undefined;
    };
  }

  private async loadProfile(
    userId: string,
  ): Promise<{ profile: ProfileInput; updatedAt: Date }> {
    const row = await this.prisma.profile.findUnique({
      where: { userId },
      select: { data: true, updatedAt: true },
    });
    if (!row)
      throw new ApiException(
        404,
        'PROFILE_NOT_FOUND',
        '저장된 프로필이 없습니다',
      );
    return {
      profile: row.data as unknown as ProfileInput,
      updatedAt: row.updatedAt,
    };
  }

  private judge(
    row: Row,
    profile: ProfileInput,
    now: Date,
    lookup: (id: string) => PublishedRecord | undefined,
  ): Judgment {
    try {
      const body = judgeRecord(
        row.currentRecord?.record as RecordInput,
        profile,
        {
          now,
          departments: this.departments,
          lookup,
          targetName: row.title,
          targetId: row.id,
        },
      );
      return { scholarshipId: row.id, ...body };
    } catch (err) {
      // 레코드 하나가 깨져도 목록 전체가 실패하지 않게, 그 공고만 "확인 필요"로 둔다.
      this.logger.error(
        `판정 실패 notice=${row.id}: ${(err as Error).message}`,
      );
      return {
        scholarshipId: row.id,
        result: 'check_needed',
        conditions: [],
        selfChecks: [],
        unparsed: [],
        duplicate: {
          result: 'unknown',
          reasons: [
            {
              rule: 'none',
              effect: 'unknown',
              text: '판정에 실패해 확인이 필요합니다',
              evidence: null,
            },
          ],
          affectsExisting: [],
        },
        deadlinePassed: false,
      };
    }
  }
}
