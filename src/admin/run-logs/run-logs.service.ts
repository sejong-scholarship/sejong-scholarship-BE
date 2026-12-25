import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { RunLogsDto, RunLogsQueryDto } from './run-logs.dto.js';

export type RunKind = 'collection' | 'structuring';

// 수집·구조화 공용 run_logs 읽기 (ADM-L1 · ADM-S6). 쓰기는 pipeline 워커만 한다.
@Injectable()
export class RunLogsService {
  constructor(private readonly prisma: PrismaService) {}

  // finished는 로그를 읽기 *전에* 계산한 값이어야 한다 (끝난 뒤에 쓰이는 줄을 놓치지 않게).
  async read(
    kind: RunKind,
    runId: string,
    query: RunLogsQueryDto,
    finished: boolean,
  ): Promise<RunLogsDto> {
    const rows = await this.prisma.runLog.findMany({
      where: {
        runKind: kind,
        runId,
        ...(query.after === undefined ? {} : { seq: { gt: query.after } }),
      },
      orderBy: { seq: 'asc' },
      take: query.limit + 1,
      select: { seq: true, at: true, level: true, message: true },
    });
    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      items,
      nextAfter:
        items.length > 0 ? items[items.length - 1].seq : (query.after ?? null),
      done: finished && !hasMore,
    };
  }
}
