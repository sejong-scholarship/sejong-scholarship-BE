import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
  type RecordInput,
} from '../matching/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { JudgmentListDto } from './judgments.dto.js';

// status = published 이고 current_record_id 가 있는 공고만 판정한다.
const PUBLISHED = { status: 'published', currentRecordId: { not: null } } as const;
// 판정에는 id 와 레코드 JSON 만 필요하다 (본문·첨부 텍스트는 읽지 않는다).
const SELECT = {
  id: true,
  currentRecord: { select: { record: true } },
} satisfies Prisma.NoticeSelect;
type Row = Prisma.NoticeGetPayload<{ select: typeof SELECT }>;

@Injectable()
export class JudgmentsService {
  private readonly logger = new Logger(JudgmentsService.name);
  private readonly departments: DepartmentIndex = loadDepartments();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(userId: string): Promise<JudgmentListDto> {
    const { profile, updatedAt } = await this.loadProfile(userId);
    const rows = (await this.prisma.notice.findMany({
      where: PUBLISHED,
      select: SELECT,
      orderBy: [{ postedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    })) as Row[];
    const now = this.clock.now();
    return {
      profileUpdatedAt: updatedAt.toISOString(),
      items: rows.map((row) => summarizeJudgment(this.judge(row, profile, now))),
    };
  }

  async get(userId: string, scholarshipId: string): Promise<Judgment> {
    const { profile } = await this.loadProfile(userId);
    const row = isUuid(scholarshipId)
      ? ((await this.prisma.notice.findFirst({
          where: { id: scholarshipId, ...PUBLISHED },
          select: SELECT,
        })) as Row | null)
      : null;
    if (!row) throw new ApiException(404, 'NOT_FOUND', '공고를 찾을 수 없습니다');
    return this.judge(row, profile, this.clock.now());
  }

  private async loadProfile(userId: string): Promise<{ profile: ProfileInput; updatedAt: Date }> {
    const row = await this.prisma.profile.findUnique({
      where: { userId },
      select: { data: true, updatedAt: true },
    });
    if (!row) throw new ApiException(404, 'PROFILE_NOT_FOUND', '저장된 프로필이 없습니다');
    return { profile: row.data as unknown as ProfileInput, updatedAt: row.updatedAt };
  }

  private judge(row: Row, profile: ProfileInput, now: Date): Judgment {
    try {
      const body = judgeRecord(row.currentRecord?.record as RecordInput, profile, {
        now,
        departments: this.departments,
      });
      return { scholarshipId: row.id, ...body };
    } catch (err) {
      // 레코드 하나가 깨져도 목록 전체가 실패하지 않게, 그 공고만 "확인 필요"로 둔다.
      this.logger.error(`판정 실패 notice=${row.id}: ${(err as Error).message}`);
      return {
        scholarshipId: row.id,
        result: 'check_needed',
        conditions: [],
        selfChecks: [],
        unparsed: [],
        duplicatePending: false,
        deadlinePassed: false,
      };
    }
  }
}
