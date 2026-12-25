import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { CLOCK, type Clock } from '../common/clock.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  amountSummary,
  type TrackLike,
} from '../scholarships/record-summary.js';
import { buildIcs, type IcsNotice, type IcsScheduleStep } from './ics.js';

// 일정·이름·금액에 필요한 것만 읽는다 (본문·첨부 제외)
const SELECT = {
  id: true,
  title: true,
  organization: true,
  url: true,
  currentRecord: { select: { record: true, version: true } },
} satisfies Prisma.NoticeSelect;

interface RecordLike {
  name?: unknown;
  organization?: unknown;
  schedule?: unknown;
  tracks?: unknown;
  source?: { url?: unknown };
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v : null;

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** ids(중복 제거 상태)에 해당하는 게시 공고로 .ics 를 만든다. 요청 순서를 유지한다. */
  async export(
    ids: readonly string[],
  ): Promise<{ body: string; skipped: number }> {
    const rows = await this.prisma.notice.findMany({
      where: {
        id: { in: [...ids] },
        status: 'published',
        currentRecordId: { not: null },
      },
      select: SELECT,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const notices: IcsNotice[] = [];
    for (const id of ids) {
      const row = byId.get(id);
      if (!row?.currentRecord) continue;
      const rec = row.currentRecord.record as RecordLike;
      notices.push({
        id: row.id,
        name: str(rec.name) ?? row.title,
        organization: str(rec.organization) ?? row.organization,
        url: row.url ?? str(rec.source?.url),
        amountSummary: amountSummary(
          Array.isArray(rec.tracks) ? (rec.tracks as TrackLike[]) : undefined,
        ),
        version: row.currentRecord.version,
        schedule: Array.isArray(rec.schedule)
          ? (rec.schedule as IcsScheduleStep[])
          : [],
      });
    }
    return {
      body: buildIcs(notices, this.clock.now()),
      skipped: ids.length - notices.length,
    };
  }
}
