import { ApiExtraModels, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CollectionRunTrigger, StructuringRunStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ErrorResponseDto } from '../../common/error-response.dto.js';

export const STRUCTURING_SOURCES = [
  'sejong_board',
  'kosaf_api',
  'manual',
] as const;
export type StructuringSource = (typeof STRUCTURING_SOURCES)[number];

export const DEFAULT_STRUCTURING_LIMIT = 50;

export class CreateStructuringRunDto {
  @ApiPropertyOptional({
    enum: STRUCTURING_SOURCES,
    description: '생략하면 전체 출처',
  })
  @IsOptional()
  @IsIn(STRUCTURING_SOURCES)
  source?: StructuringSource;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 2000,
    default: DEFAULT_STRUCTURING_LIMIT,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  limit?: number;

  @ApiPropertyOptional({
    default: false,
    description: 'Batch API (50% 할인, 최대 24시간)',
  })
  @IsOptional()
  @IsBoolean()
  batch?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: '실패한 공고도 다시 대상에 포함',
  })
  @IsOptional()
  @IsBoolean()
  retryFailed?: boolean;
}

export class ListStructuringRunsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}

export class StructuringOptionsDto {
  @ApiPropertyOptional({ enum: STRUCTURING_SOURCES })
  source?: StructuringSource;

  @ApiProperty({ minimum: 1, maximum: 2000 })
  limit: number;

  @ApiProperty()
  batch: boolean;

  @ApiProperty()
  retryFailed: boolean;
}

const jsonObject = { type: 'object', additionalProperties: true } as const;

// structuring_runs 행(camelCase) + 계산 필드 approveExpiresAt
export class StructuringRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CollectionRunTrigger, enumName: 'CollectionRunTrigger' })
  trigger: CollectionRunTrigger;

  @ApiProperty({ type: String, nullable: true })
  requestedBy: string | null;

  @ApiProperty({ enum: StructuringRunStatus, enumName: 'StructuringRunStatus' })
  status: StructuringRunStatus;

  @ApiProperty({ type: StructuringOptionsDto })
  options: StructuringOptionsDto;

  @ApiProperty({
    ...jsonObject,
    nullable: true,
    description:
      '워커가 쓴 예상 비용: { targets, excluded, mode, model, inputTokens, outputTokens, estCostUsd, worstCostUsd, limitUsd, allowed, mock }',
  })
  estimate: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  estimatedAt: Date | null;

  @ApiProperty({ type: String, nullable: true })
  approvedBy: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt: Date | null;

  @ApiProperty()
  cancelRequested: boolean;

  @ApiProperty({ format: 'date-time' })
  requestedAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finishedAt: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  heartbeatAt: Date | null;

  @ApiProperty({ type: String, nullable: true, description: '호스트명-PID' })
  workerId: string | null;

  @ApiProperty({
    ...jsonObject,
    nullable: true,
    description:
      '{ phase: "estimating"|"submitting"|"waiting_batch"|"structuring"|"saving", processed, total, batchId? }',
  })
  progress: Record<string, unknown> | null;

  @ApiProperty({
    ...jsonObject,
    nullable: true,
    description:
      '{ counts, failedReasons, usage, costUsd, batchId, quotesTotal, quotesFailed, unparsedMoved, mock, cancelled }',
  })
  result: Record<string, unknown> | null;

  @ApiProperty({ type: String, nullable: true, description: '실패 사유 한 줄' })
  error: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'estimatedAt + 60분. 이 시각이 지나면 승인은 409 estimate_stale',
  })
  approveExpiresAt: Date | null;
}

export class StructuringRunListDto {
  @ApiProperty({
    type: StructuringRunDto,
    isArray: true,
    description: '최신순',
  })
  items: StructuringRunDto[];
}

export class StructuringRunActiveErrorDto extends ErrorResponseDto {
  @ApiProperty({ example: 'structuring_run_active' })
  declare code: string;

  @ApiProperty({ type: StructuringRunDto, required: false })
  run?: StructuringRunDto;
}

export class NoticeCountsDto {
  @ApiProperty() collected: number;
  @ApiProperty() failed: number;
  @ApiProperty() published: number;
  @ApiProperty() hidden: number;
}

export class NoticeTotalsDto extends NoticeCountsDto {
  @ApiProperty() structured: number;
}

@ApiExtraModels(NoticeCountsDto)
export class StructuringSummaryDto {
  @ApiProperty({ type: NoticeTotalsDto })
  notices: NoticeTotalsDto;

  @ApiProperty({
    type: 'object',
    additionalProperties: { $ref: '#/components/schemas/NoticeCountsDto' },
    description: '출처별 공고 수 (키: sejong_board · kosaf_api · manual 등)',
  })
  bySource: Record<string, NoticeCountsDto>;

  @ApiProperty({ description: '구조화 실행 result.costUsd 합 (mock 제외)' })
  totalCostUsd: number;
}
