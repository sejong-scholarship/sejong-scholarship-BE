import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type CollectionRun, Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { ApiException } from '../../common/api-exception.js';
import { CLOCK, type Clock } from '../../common/clock.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { RunLogsDto, RunLogsQueryDto } from '../run-logs/run-logs.dto.js';
import { RunLogsService } from '../run-logs/run-logs.service.js';
import { toOptionsJson } from '../collection-options.dto.js';
import type { CollectionRunDto } from './collection-run.dto.js';
import type { CreateCollectionRunDto } from './create-collection-run.dto.js';
import type { ListCollectionRunsQueryDto } from './list-collection-runs.query.js';
import { isStale } from './stale.js';

const ACTIVE = ['queued', 'running'] as const;
// 상태가 바뀌는 중에 겹치면 다시 읽어 판단한다 (워커가 같은 행을 동시에 바꿀 수 있음)
const MAX_ATTEMPTS = 3;

@Injectable()
export class CollectionRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logs: RunLogsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // ADM-2. 같은 source의 queued·running은 DB 부분 고유 인덱스
  // (collection_runs_source_active_key)가 최대 1개로 막는다 → 동시 요청도 하나만 성공.
  async create(dto: CreateCollectionRunDto, adminUsername: string): Promise<CollectionRunDto> {
    for (let attempt = 1; ; attempt++) {
      const active = await this.findActive(dto.source);
      if (active) throw this.runInProgress(active);
      try {
        const run = await this.prisma.collectionRun.create({
          data: {
            source: dto.source,
            trigger: 'manual',
            requestedBy: adminUsername, // 로그인한 관리자 (본문 requestedBy는 무시)
            options: toOptionsJson(dto.options) as Prisma.InputJsonObject,
          },
        });
        return this.toDto(run);
      } catch (e) {
        // 다른 요청이 먼저 넣었다 → 그 실행을 찾아 409. 그새 끝났으면 다시 시도.
        if (!isUniqueViolation(e) || attempt >= MAX_ATTEMPTS) throw e;
      }
    }
  }

  async list(query: ListCollectionRunsQueryDto): Promise<CollectionRunDto[]> {
    const runs = await this.prisma.collectionRun.findMany({
      where: query.source ? { source: query.source } : {},
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    const now = this.clock.now();
    return runs.map((r) => this.toDto(r, now));
  }

  async get(id: string): Promise<CollectionRunDto> {
    return this.toDto(await this.findOrThrow(id));
  }

  // ADM-5. queued → 바로 cancelled, running → cancel_requested, 끝난 실행 → 409.
  // 조건부 updateMany로 워커와 겹쳐도 상태를 덮어쓰지 않는다.
  async cancel(id: string): Promise<CollectionRunDto> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const run = await this.findOrThrow(id);
      if (run.status === 'queued') {
        const { count } = await this.prisma.collectionRun.updateMany({
          where: { id, status: 'queued' },
          data: { status: 'cancelled', finishedAt: this.clock.now() },
        });
        if (count === 1) return this.get(id);
      } else if (run.status === 'running') {
        if (run.cancelRequested) return this.toDto(run);
        const { count } = await this.prisma.collectionRun.updateMany({
          where: { id, status: 'running' },
          data: { cancelRequested: true },
        });
        if (count === 1) return this.get(id);
      } else {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'RUN_FINISHED',
          '이미 끝난 수집은 취소할 수 없습니다',
        );
      }
    }
    throw new ApiException(
      HttpStatus.CONFLICT,
      'RUN_FINISHED',
      '수집 상태가 바뀌는 중입니다. 다시 시도하세요',
    );
  }

  // ADM-L1. 끝난 상태(succeeded·failed·cancelled)이고 더 줄 게 없으면 done.
  async readLogs(id: string, query: RunLogsQueryDto): Promise<RunLogsDto> {
    const run = await this.findOrThrow(id);
    const finished = ['succeeded', 'failed', 'cancelled'].includes(run.status);
    return this.logs.read('collection', id, query, finished);
  }

  private findActive(source: string): Promise<CollectionRun | null> {
    return this.prisma.collectionRun.findFirst({
      where: { source, status: { in: [...ACTIVE] } },
      orderBy: { requestedAt: 'desc' },
    });
  }

  private async findOrThrow(id: string): Promise<CollectionRun> {
    // uuid 형식이 아니면 DB까지 가지 않고 없는 것으로 (계약: 404)
    const run = isUUID(id) ? await this.prisma.collectionRun.findUnique({ where: { id } }) : null;
    if (!run) throw new NotFoundException('수집 실행을 찾을 수 없습니다');
    return run;
  }

  private runInProgress(active: CollectionRun): ApiException {
    return new ApiException(
      HttpStatus.CONFLICT,
      'RUN_IN_PROGRESS',
      '이미 대기·실행 중인 수집이 있습니다',
      {
        run: this.toDto(active),
      },
    );
  }

  private toDto(run: CollectionRun, now: Date = this.clock.now()): CollectionRunDto {
    return {
      ...run,
      options: run.options as CollectionRunDto['options'],
      progress: run.progress as CollectionRunDto['progress'],
      result: run.result as CollectionRunDto['result'],
      stale: isStale(run, now),
    };
  }
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
