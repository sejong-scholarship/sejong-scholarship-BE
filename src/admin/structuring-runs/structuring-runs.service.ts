import {
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type StructuringRun, Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { ApiException } from '../../common/api-exception.js';
import { CLOCK, type Clock } from '../../common/clock.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { RunLogsDto, RunLogsQueryDto } from '../run-logs/run-logs.dto.js';
import { RunLogsService } from '../run-logs/run-logs.service.js';
import {
  type CreateStructuringRunDto,
  DEFAULT_STRUCTURING_LIMIT,
  type ListStructuringRunsQueryDto,
  type NoticeCountsDto,
  type StructuringRunDto,
  type StructuringRunListDto,
  type StructuringSummaryDto,
} from './structuring-run.dto.js';

export const APPROVE_VALID_MS = 60 * 60_000;
const ACTIVE = [
  'estimating',
  'awaiting_approval',
  'queued',
  'running',
] as const;
const FINISHED = ['succeeded', 'failed', 'cancelled'] as const;
// 워커·다른 요청과 상태가 겹쳐 바뀌면 다시 읽어 판단한다
const MAX_ATTEMPTS = 3;

@Injectable()
export class StructuringRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logs: RunLogsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ADM-S1. 진행 중 실행은 DB 부분 고유 인덱스(structuring_runs_single_active)가 전체 1개로 막는다.
  async create(
    dto: CreateStructuringRunDto,
    adminUsername: string,
  ): Promise<StructuringRunDto> {
    const options = {
      ...(dto.source === undefined ? {} : { source: dto.source }),
      limit: dto.limit ?? DEFAULT_STRUCTURING_LIMIT,
      batch: dto.batch ?? false,
      retryFailed: dto.retryFailed ?? false,
    };
    for (let attempt = 1; ; attempt++) {
      const active = await this.findActive();
      if (active) throw this.runActive(active);
      try {
        const run = await this.prisma.structuringRun.create({
          data: { trigger: 'manual', requestedBy: adminUsername, options },
        });
        return this.toDto(run);
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        if (attempt >= MAX_ATTEMPTS)
          throw this.runActive(await this.findActive());
      }
    }
  }

  // ADM-S2
  async list(
    query: ListStructuringRunsQueryDto,
  ): Promise<StructuringRunListDto> {
    const runs = await this.prisma.structuringRun.findMany({
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    return { items: runs.map((r) => this.toDto(r)) };
  }

  // ADM-S3
  async get(id: string): Promise<StructuringRunDto> {
    return this.toDto(await this.findOrThrow(id));
  }

  // ADM-S4. 조건부 updateMany로 워커·취소와 겹쳐도 상태를 덮어쓰지 않는다.
  async approve(id: string, adminUsername: string): Promise<StructuringRunDto> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const run = await this.findOrThrow(id);
      if (run.status !== 'awaiting_approval') throw this.invalidStatus(run);
      if ((run.estimate as { allowed?: unknown } | null)?.allowed !== true) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'ESTIMATE_NOT_ALLOWED',
          '예상 비용이 상한을 넘거나 실행할 수 없는 상태라 승인할 수 없습니다',
        );
      }
      const now = this.clock.now();
      const expires = approveExpiresAt(run);
      if (!expires || now.getTime() > expires.getTime()) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'ESTIMATE_STALE',
          '예상 비용이 오래되었습니다. 취소하고 새로 요청하세요',
        );
      }
      const { count } = await this.prisma.structuringRun.updateMany({
        where: { id, status: 'awaiting_approval' },
        data: { status: 'queued', approvedBy: adminUsername, approvedAt: now },
      });
      if (count === 1) return this.get(id);
    }
    throw this.changing();
  }

  // ADM-S5. estimating·awaiting_approval·queued → 바로 cancelled, running → cancel_requested.
  async cancel(id: string): Promise<StructuringRunDto> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const run = await this.findOrThrow(id);
      if (run.status === 'running') {
        if (run.cancelRequested) return this.toDto(run);
        const { count } = await this.prisma.structuringRun.updateMany({
          where: { id, status: 'running' },
          data: { cancelRequested: true },
        });
        if (count === 1) return this.get(id);
      } else if (
        ['estimating', 'awaiting_approval', 'queued'].includes(run.status)
      ) {
        const { count } = await this.prisma.structuringRun.updateMany({
          where: {
            id,
            status: { in: ['estimating', 'awaiting_approval', 'queued'] },
          },
          data: { status: 'cancelled', finishedAt: this.clock.now() },
        });
        if (count === 1) return this.get(id);
      } else {
        throw this.invalidStatus(run);
      }
    }
    throw this.changing();
  }

  // ADM-S6
  async readLogs(id: string, query: RunLogsQueryDto): Promise<RunLogsDto> {
    const run = await this.findOrThrow(id);
    return this.logs.read(
      'structuring',
      id,
      query,
      (FINISHED as readonly string[]).includes(run.status),
    );
  }

  // ADM-S7
  async summary(): Promise<StructuringSummaryDto> {
    const [groups, runs] = await Promise.all([
      this.prisma.notice.groupBy({
        by: ['source', 'status'],
        _count: { _all: true },
      }),
      this.prisma.structuringRun.findMany({
        where: {
          status: { in: [...FINISHED] },
          result: { not: Prisma.AnyNull },
        },
        select: { result: true },
      }),
    ]);
    const notices = {
      collected: 0,
      failed: 0,
      published: 0,
      hidden: 0,
      structured: 0,
    };
    const bySource: Record<string, NoticeCountsDto> = {};
    for (const g of groups) {
      const n = g._count._all;
      notices[g.status] += n;
      if (g.status === 'structured') continue; // bySource에는 structured가 없다 (계약)
      (bySource[g.source] ??= {
        collected: 0,
        failed: 0,
        published: 0,
        hidden: 0,
      })[g.status] += n;
    }
    let totalCostUsd = 0;
    for (const { result } of runs) {
      const r = result as { costUsd?: unknown; mock?: unknown } | null;
      if (r?.mock === true) continue;
      if (typeof r?.costUsd === 'number' && Number.isFinite(r.costUsd))
        totalCostUsd += r.costUsd;
    }
    return {
      notices,
      bySource,
      totalCostUsd: Math.round(totalCostUsd * 1e6) / 1e6,
    };
  }

  private findActive(): Promise<StructuringRun | null> {
    return this.prisma.structuringRun.findFirst({
      where: { status: { in: [...ACTIVE] } },
      orderBy: { requestedAt: 'desc' },
    });
  }

  private async findOrThrow(id: string): Promise<StructuringRun> {
    const run = isUUID(id)
      ? await this.prisma.structuringRun.findUnique({ where: { id } })
      : null;
    if (!run) throw new NotFoundException('구조화 실행을 찾을 수 없습니다');
    return run;
  }

  private runActive(active: StructuringRun | null): ApiException {
    return new ApiException(
      HttpStatus.CONFLICT,
      'STRUCTURING_RUN_ACTIVE',
      '이미 진행 중인 구조화 실행이 있습니다',
      active ? { run: this.toDto(active) } : {},
    );
  }

  private invalidStatus(run: StructuringRun): ApiException {
    return new ApiException(
      HttpStatus.CONFLICT,
      'INVALID_STATUS',
      `현재 상태(${run.status})에서는 할 수 없습니다`,
    );
  }

  private changing(): ApiException {
    return new ApiException(
      HttpStatus.CONFLICT,
      'INVALID_STATUS',
      '실행 상태가 바뀌는 중입니다. 다시 시도하세요',
    );
  }

  private toDto(run: StructuringRun): StructuringRunDto {
    return {
      ...run,
      options: run.options as unknown as StructuringRunDto['options'],
      estimate: run.estimate as StructuringRunDto['estimate'],
      progress: run.progress as StructuringRunDto['progress'],
      result: run.result as StructuringRunDto['result'],
      approveExpiresAt: approveExpiresAt(run),
    };
  }
}

function approveExpiresAt(
  run: Pick<StructuringRun, 'estimatedAt'>,
): Date | null {
  return run.estimatedAt
    ? new Date(run.estimatedAt.getTime() + APPROVE_VALID_MS)
    : null;
}

function isUniqueViolation(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'
  );
}
