import { ApiProperty } from '@nestjs/swagger';
import { CollectionRunStatus, CollectionRunTrigger } from '@prisma/client';
import { ErrorResponseDto } from '../../common/error-response.dto.js';
import { CollectionOptionsDto } from '../collection-options.dto.js';

const jsonObject = { type: 'object', additionalProperties: true } as const;

// collection_runs 행(camelCase) + 계산 필드 stale
export class CollectionRunDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'sejong_board' })
  source: string;

  @ApiProperty({ enum: CollectionRunTrigger, enumName: 'CollectionRunTrigger' })
  trigger: CollectionRunTrigger;

  @ApiProperty({ type: String, nullable: true })
  requestedBy: string | null;

  @ApiProperty({ enum: CollectionRunStatus, enumName: 'CollectionRunStatus' })
  status: CollectionRunStatus;

  @ApiProperty({ type: CollectionOptionsDto })
  options: CollectionOptionsDto;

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

  @ApiProperty({
    type: String,
    nullable: true,
    description: '워커 식별자 (호스트명-PID)',
  })
  workerId: string | null;

  @ApiProperty({
    ...jsonObject,
    nullable: true,
    description:
      '{ phase: "listing"|"fetching"|"saving", listed, processed, total?, current? }',
  })
  progress: Record<string, unknown> | null;

  @ApiProperty({
    ...jsonObject,
    nullable: true,
    description:
      'pipeline RunResult: { counts: {new, changed, unchanged, skipped, failed}, listed, warnings[], errors[], attachments_enabled, cancelled, dry_run }',
  })
  result: Record<string, unknown> | null;

  @ApiProperty({ type: String, nullable: true, description: '실패 사유 한 줄' })
  error: string | null;

  @ApiProperty({
    description:
      'queued인데 10분 넘게 대기 또는 running인데 heartbeat가 2분 넘게 없음 (워커가 꺼졌을 가능성)',
  })
  stale: boolean;
}

export class RunInProgressErrorDto extends ErrorResponseDto {
  @ApiProperty({ example: 'RUN_IN_PROGRESS' })
  declare code: string;

  @ApiProperty({
    type: CollectionRunDto,
    description: '이미 대기·실행 중인 실행',
  })
  run: CollectionRunDto;
}
