import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PageQueryDto } from '../common/pagination.js';

export const CATEGORIES = ['internal', 'external_recommended', 'external_direct'] as const;
export const APPLY_ROUTES = ['school', 'institution', 'both'] as const;
export const DEADLINE_FILTERS = ['open', 'all'] as const;
export const SORTS = ['deadline', 'recent'] as const;

export class ListScholarshipsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: CATEGORIES })
  @IsOptional()
  @IsIn(CATEGORIES)
  category?: (typeof CATEGORIES)[number];

  @ApiPropertyOptional({ enum: APPLY_ROUTES })
  @IsOptional()
  @IsIn(APPLY_ROUTES)
  applyRoute?: (typeof APPLY_ROUTES)[number];

  @ApiPropertyOptional({
    enum: DEADLINE_FILTERS,
    default: 'open',
    description: 'open: 마감이 지나지 않았거나 마감이 없는 공고',
  })
  @IsOptional()
  @IsIn(DEADLINE_FILTERS)
  deadline: (typeof DEADLINE_FILTERS)[number] = 'open';

  @ApiPropertyOptional({
    enum: SORTS,
    default: 'deadline',
    description: 'deadline: 마감 임박순 (마감 없는 공고는 뒤), recent: 게시일 최신순',
  })
  @IsOptional()
  @IsIn(SORTS)
  sort: (typeof SORTS)[number] = 'deadline';
}

export class ScholarshipSummaryDto {
  @ApiProperty({ format: 'uuid', description: 'notices.id' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ nullable: true, type: String })
  organization: string | null;

  @ApiProperty({ enum: CATEGORIES, nullable: true })
  category: string | null;

  @ApiProperty({ enum: APPLY_ROUTES, nullable: true })
  applyRoute: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description:
      '가장 이른 마감 단계(is_deadline)의 end. 날짜만 있으면 그날 23:59:59 KST. 없으면 null',
  })
  deadline: string | null;

  @ApiProperty({ nullable: true, type: String, example: '300만원' })
  amountSummary: string | null;

  @ApiProperty({ nullable: true, type: String })
  url: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  postedAt: string | null;
}

export class ScholarshipAttachmentDto {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['pdf', 'hwp', 'hwpx', 'other'] })
  kind: string;
}

export class ScholarshipDetailDto extends ScholarshipSummaryDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: '자격요건 스키마 v1 레코드 전체 (근거 포함)',
  })
  record: Record<string, unknown>;

  @ApiProperty()
  bodyText: string;

  @ApiProperty({ type: [ScholarshipAttachmentDto] })
  attachments: ScholarshipAttachmentDto[];
}

export class ScholarshipListDto {
  @ApiProperty({ type: [ScholarshipSummaryDto] })
  items: ScholarshipSummaryDto[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  limit: number;
}
