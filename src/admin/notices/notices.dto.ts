import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../common/pagination.js';

export const NOTICE_STATUSES = [
  'collected',
  'structured',
  'failed',
  'published',
  'hidden',
] as const;
export const NOTICE_SOURCES = ['sejong_board', 'kosaf_api', 'manual'] as const;
export const SETTABLE_STATUSES = ['published', 'hidden'] as const;

// multipart의 빈 칸은 빈 문자열로 오므로 "없음"으로 본다
const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export class CreateNoticeDto {
  @ApiProperty({ maxLength: 500 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  title: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  organization?: string;

  @ApiPropertyOptional({ description: '원문 주소 (http/https)' })
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2000)
  url?: string;

  @ApiProperty({ description: '공고 본문 텍스트' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200_000)
  bodyText: string;
}

// OpenAPI 문서용 (multipart 본문 형태)
export class CreateNoticeFormDto extends CreateNoticeDto {
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description: 'PDF 최대 3개, 각 20MB. 텍스트만 추출해 저장하고 원본은 저장하지 않는다',
  })
  files?: unknown[];
}

export class ListNoticesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: NOTICE_STATUSES })
  @IsOptional()
  @IsIn(NOTICE_STATUSES)
  status?: (typeof NOTICE_STATUSES)[number];

  @ApiPropertyOptional({ enum: NOTICE_SOURCES })
  @IsOptional()
  @IsIn(NOTICE_SOURCES)
  source?: (typeof NOTICE_SOURCES)[number];

  @ApiPropertyOptional({ description: '제목 검색 (부분 일치, 대소문자 무시)' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class UpdateNoticeStatusDto {
  @ApiProperty({ enum: SETTABLE_STATUSES })
  @IsIn(SETTABLE_STATUSES)
  status: (typeof SETTABLE_STATUSES)[number];

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class NoticeAttachmentDto {
  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ['pdf', 'hwp', 'hwpx', 'other'] })
  kind: string;

  @ApiPropertyOptional({ type: String })
  url?: string;

  @ApiPropertyOptional({ type: String, description: '추출한 텍스트' })
  text?: string;

  @ApiPropertyOptional({ type: String })
  skipped_reason?: string;
}

export class NoticeSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: NOTICE_SOURCES })
  source: string;

  @ApiProperty()
  sourceId: string;

  @ApiProperty({ nullable: true, type: String })
  url: string | null;

  @ApiProperty()
  title: string;

  @ApiProperty({ nullable: true, type: String })
  organization: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  postedAt: string | null;

  @ApiProperty({ enum: ['application', 'result', 'payment', 'other'] })
  noticeType: string;

  @ApiProperty({ enum: NOTICE_STATUSES })
  status: string;

  @ApiProperty({ nullable: true, type: String })
  statusReason: string | null;

  @ApiProperty()
  needsReview: boolean;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  currentRecordId: string | null;

  @ApiProperty({ format: 'date-time' })
  updatedAt: string;
}

export class NoticeDto extends NoticeSummaryDto {
  @ApiProperty()
  bodyText: string;

  @ApiProperty({ type: [NoticeAttachmentDto] })
  attachments: NoticeAttachmentDto[];

  @ApiProperty({ format: 'date-time' })
  firstSeenAt: string;

  @ApiProperty({ format: 'date-time' })
  fetchedAt: string;
}

export class ScholarshipRecordVersionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  version: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  record: Record<string, unknown>;

  @ApiProperty({ enum: ['llm', 'admin'] })
  structuredBy: string;

  @ApiProperty({ nullable: true, type: String })
  model: string | null;

  @ApiProperty({ nullable: true, type: String })
  createdBy: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;
}

export class NoticeDetailDto extends NoticeDto {
  @ApiProperty({
    type: [ScholarshipRecordVersionDto],
    description: '구조화 버전 (최신 버전이 먼저)',
  })
  records: ScholarshipRecordVersionDto[];
}

export class NoticeListDto {
  @ApiProperty({ type: [NoticeSummaryDto] })
  items: NoticeSummaryDto[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  limit: number;
}
