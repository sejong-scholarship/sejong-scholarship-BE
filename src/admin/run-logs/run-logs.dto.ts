import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const RUN_LOG_LEVELS = ['info', 'warn', 'error'] as const;

export class RunLogsQueryDto {
  @ApiPropertyOptional({
    minimum: 0,
    description: '이 seq 이후(초과)의 줄만. 생략하면 처음부터',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  after?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 1000, default: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit: number = 500;
}

export class RunLogLineDto {
  @ApiProperty({ description: '실행마다 1부터' })
  seq: number;

  @ApiProperty({ format: 'date-time' })
  at: Date;

  @ApiProperty({ enum: RUN_LOG_LEVELS })
  level: string;

  @ApiProperty({ maxLength: 500 })
  message: string;
}

export class RunLogsDto {
  @ApiProperty({
    type: RunLogLineDto,
    isArray: true,
    description: 'seq 오름차순',
  })
  items: RunLogLineDto[];

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      '마지막 줄의 seq. 줄이 없으면 요청한 after, after도 없으면 null',
  })
  nextAfter: number | null;

  @ApiProperty({
    description:
      '실행이 끝났고(succeeded·failed·cancelled) 더 줄 로그가 없으면 true',
  })
  done: boolean;
}
