import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Notice, Prisma, ScholarshipRecord } from '@prisma/client';
import { CLOCK, type Clock } from '../common/clock.js';
import { isUuid } from '../common/pagination.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { amountSummary, earliestDeadline, isOpen } from './record-summary.js';
import type {
  ListScholarshipsQueryDto,
  ScholarshipDetailDto,
  ScholarshipListDto,
  ScholarshipSummaryDto,
} from './scholarships.dto.js';

type Published = Notice & { currentRecord: ScholarshipRecord };
// 목록에 필요한 컬럼만 (본문·첨부는 상세에서만)
const LIST_SELECT = {
  id: true,
  title: true,
  organization: true,
  url: true,
  postedAt: true,
  currentRecord: { select: { record: true } },
} satisfies Prisma.NoticeSelect;
type ListRow = Prisma.NoticeGetPayload<{ select: typeof LIST_SELECT }>;
type Item = {
  summary: ScholarshipSummaryDto;
  deadline: Date | null;
  postedAt: Date | null;
};

// status = published 이고 current_record_id 가 있는 공고만 학생에게 나간다.
const PUBLISHED = {
  status: 'published',
  currentRecordId: { not: null },
} as const;

@Injectable()
export class ScholarshipsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // 마감은 레코드 JSON 안에 있어 DB에서 정렬·필터할 수 없다. 게시 공고 수가 수백 건 수준이라
  // 전부 읽어 메모리에서 거른다 (규모가 커지면 notices에 deadline 컬럼을 두는 마이그레이션이 필요).
  async list(query: ListScholarshipsQueryDto): Promise<ScholarshipListDto> {
    const rows = (await this.prisma.notice.findMany({
      where: PUBLISHED,
      select: LIST_SELECT,
    })) as unknown as ListRow[];
    const now = this.clock.now();

    const items = rows
      .map(toItem)
      .filter(({ summary }) => !query.category || summary.category === query.category)
      .filter(({ summary }) => !query.applyRoute || summary.applyRoute === query.applyRoute)
      .filter(({ deadline }) => query.deadline === 'all' || isOpen(deadline, now));

    items.sort(query.sort === 'recent' ? byRecent : byDeadline);

    const start = (query.page - 1) * query.limit;
    return {
      items: items.slice(start, start + query.limit).map((i) => i.summary),
      total: items.length,
      page: query.page,
      limit: query.limit,
    };
  }

  async get(id: string): Promise<ScholarshipDetailDto> {
    const notFound = () => new NotFoundException('공고를 찾을 수 없습니다');
    if (!isUuid(id)) throw notFound();
    const row = (await this.prisma.notice.findFirst({
      where: { id, ...PUBLISHED },
      include: { currentRecord: true },
    })) as Published | null;
    if (!row) throw notFound();
    const attachments = (row.attachments as Array<{ name?: string; kind?: string }>).map((a) => ({
      name: a.name ?? '',
      kind: a.kind ?? 'other',
    }));
    return Object.assign(toItem(row).summary, {
      record: row.currentRecord.record as Record<string, unknown>,
      bodyText: row.bodyText,
      attachments,
    });
  }
}

function toItem(row: ListRow | Published): Item {
  const record = (row.currentRecord as { record: unknown }).record as {
    name?: string;
    organization?: string;
    category?: string;
    apply_route?: string;
    schedule?: Parameters<typeof earliestDeadline>[0];
    tracks?: Parameters<typeof amountSummary>[0];
  };
  const deadline = earliestDeadline(record.schedule);
  return {
    deadline,
    postedAt: row.postedAt,
    summary: {
      id: row.id,
      name: record.name ?? row.title,
      organization: record.organization ?? row.organization,
      category: record.category ?? null,
      applyRoute: record.apply_route ?? null,
      deadline: deadline?.toISOString() ?? null,
      amountSummary: amountSummary(record.tracks),
      url: row.url,
      postedAt: row.postedAt?.toISOString() ?? null,
    },
  };
}

function time(d: Date | null): number | null {
  return d ? d.getTime() : null;
}

// 값이 있는 쪽이 앞 (없는 값은 뒤)
function compareNullsLast(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return (a - b) * dir;
}

function byRecent(a: Item, b: Item): number {
  return (
    compareNullsLast(time(a.postedAt), time(b.postedAt), -1) ||
    a.summary.id.localeCompare(b.summary.id)
  );
}

function byDeadline(a: Item, b: Item): number {
  return compareNullsLast(time(a.deadline), time(b.deadline), 1) || byRecent(a, b);
}
