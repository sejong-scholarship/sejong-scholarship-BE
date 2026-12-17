import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const JUDGMENT_RESULTS = ['eligible', 'check_needed', 'ineligible', 'needs_client'] as const;
export const CONDITION_STATES = ['met', 'unmet', 'unknown', 'client_side'] as const;

export class EvidenceDto {
  @ApiProperty({ description: '공고 원문의 정확한 부분 문자열' })
  quote: string;

  @ApiPropertyOptional({ description: '출처 필드 (body · 첨부파일명 · CSV 컬럼명)' })
  source_field?: string;
}

export class ConditionJudgmentDto {
  @ApiProperty({ example: 'conditions[3].any_of[0][1]' })
  path: string;

  @ApiProperty({ example: 'gpa', description: '조건 타입. OR 묶음 자체는 any_of' })
  type: string;

  @ApiProperty({ enum: CONDITION_STATES })
  state: string;

  @ApiProperty({ example: '직전학기(2026-1) 평점 3.2 < 기준 3.5', description: '학생용 한 줄 사유' })
  reason: string;

  @ApiProperty({ type: EvidenceDto, nullable: true })
  evidence: EvidenceDto | null;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'client_side 조건의 기준값. income: {basis, max}, special_status: {any_of}. 브라우저가 이 값으로 최종 판정한다. (계약 추가 필드)',
    example: { basis: 'kosaf_bracket', max: 8 },
  })
  criteria?: Record<string, unknown>;
}

export class TextWithEvidenceDto {
  @ApiProperty()
  text: string;

  @ApiProperty({ type: EvidenceDto, nullable: true })
  evidence: EvidenceDto | null;
}

export class TrackJudgmentDto {
  @ApiProperty({ description: 'tracks 배열 인덱스' })
  track: number;

  @ApiPropertyOptional()
  name?: string;

  @ApiProperty({ enum: JUDGMENT_RESULTS })
  result: string;
}

export class JudgmentDto {
  @ApiProperty({ format: 'uuid', description: 'notices.id' })
  scholarshipId: string;

  @ApiProperty({
    enum: JUDGMENT_RESULTS,
    description: 'needs_client = client_side 조건이 남아 브라우저가 최종 판정',
  })
  result: string;

  @ApiProperty({ type: [ConditionJudgmentDto] })
  conditions: ConditionJudgmentDto[];

  @ApiProperty({ type: [TextWithEvidenceDto] })
  selfChecks: TextWithEvidenceDto[];

  @ApiProperty({ type: [TextWithEvidenceDto] })
  unparsed: TextWithEvidenceDto[];

  @ApiPropertyOptional({ type: [TrackJudgmentDto], description: 'track_selection = one_of 일 때만' })
  byTrack?: TrackJudgmentDto[];

  @ApiProperty()
  deadlinePassed: boolean;
}

export class JudgmentListDto {
  @ApiProperty({ type: String, format: 'date-time', description: '판정에 쓴 프로필의 마지막 저장 시각' })
  profileUpdatedAt: string;

  @ApiProperty({ type: [JudgmentDto] })
  items: JudgmentDto[];
}
