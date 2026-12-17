import { Injectable, NotFoundException } from '@nestjs/common';
import type { CollectionSchedule, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { toOptionsJson } from '../collection-options.dto.js';
import type { CollectionScheduleDto } from './collection-schedule.dto.js';
import type { UpdateCollectionScheduleDto } from './update-collection-schedule.dto.js';

@Injectable()
export class CollectionSchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<CollectionScheduleDto[]> {
    const rows = await this.prisma.collectionSchedule.findMany({
      orderBy: { source: 'asc' },
    });
    return rows.map(toDto);
  }

  // ADM-7. 행은 마이그레이션 시드로만 생긴다 — 없는 source는 404.
  async update(
    source: string,
    dto: UpdateCollectionScheduleDto,
  ): Promise<CollectionScheduleDto> {
    const { count } = await this.prisma.collectionSchedule.updateMany({
      where: { source },
      data: {
        enabled: dto.enabled,
        times: dto.times,
        ...(dto.options
          ? { options: toOptionsJson(dto.options) as Prisma.InputJsonObject }
          : {}),
        updatedAt: new Date(),
      },
    });
    if (count === 0)
      throw new NotFoundException('수집 출처를 찾을 수 없습니다');
    return toDto(
      await this.prisma.collectionSchedule.findUniqueOrThrow({
        where: { source },
      }),
    );
  }
}

function toDto(row: CollectionSchedule): CollectionScheduleDto {
  return { ...row, options: row.options as CollectionScheduleDto['options'] };
}
