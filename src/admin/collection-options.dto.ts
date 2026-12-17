import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
} from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';

// YYYY-MM-DD 이고 실제 있는 날짜 (2026-02-30 거부)
@ValidatorConstraint({ name: 'isCalendarDate' })
export class IsCalendarDate implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }

  defaultMessage(): string {
    return 'since must be a valid date in YYYY-MM-DD format';
  }
}

// collection_runs.options · collection_schedules.options 공통 형식
export class CollectionOptionsDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: 100,
    description: '목록 페이지 수',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxPages?: number;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: '이 날짜 이후 공고만 (YYYY-MM-DD)',
  })
  @IsOptional()
  @Validate(IsCalendarDate)
  since?: string;

  @ApiPropertyOptional({ description: '새 공고만' })
  @IsOptional()
  @IsBoolean()
  onlyNew?: boolean;

  @ApiPropertyOptional({
    description:
      '첨부파일 수집 요청. 실제로 받을지는 워커 SEJONG_ATTACHMENTS_ENABLED가 결정 (ADR-009)',
  })
  @IsOptional()
  @IsBoolean()
  attachments?: boolean;
}

// DTO 인스턴스 → DB jsonb 값 (undefined 필드 제거)
export function toOptionsJson(
  options: CollectionOptionsDto | undefined,
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(options ?? {})) as Record<string, unknown>;
}
