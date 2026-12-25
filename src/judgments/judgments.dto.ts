import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const JUDGMENT_RESULTS = [
  'eligible',
  'check_needed',
  'ineligible',
  'needs_client',
] as const;
export const CONDITION_STATES = [
  'met',
  'unmet',
  'unknown',
  'client_side',
] as const;

export const DUPLICATE_EFFECTS = [
  'ok',
  'reduced',
  'conflict',
  'unknown',
] as const;

export class EvidenceDto {
  @ApiProperty({ description: '공고 원문의 정확한 부분 문자열' })
  quote: string;

  @ApiPropertyOptional({
    description: '출처 필드 (body · 첨부파일명 · CSV 컬럼명)',
  })
  source_field?: string;
}

export class ConditionJudgmentDto {
  @ApiProperty({ example: 'conditions[3].any_of[0][1]' })
  path: string;

  @ApiProperty({
    example: 'gpa',
    description:
      '조건 타입. OR 묶음 자체는 any_of. 묶음 행의 state 는 멤버 상태의 합성이라 멤버에 unknown 과 client_side 가 섞이면 client_side 가 된다. 프론트는 any_of 를 항상 멤버 행(path 가 `.any_of[g][k]` 인 행)으로 다시 합성한다.',
  })
  type: string;

  @ApiProperty({
    enum: CONDITION_STATES,
    description:
      'unknown 이면 확정하지 않은 것(→ check_needed). 직전·직직전 학기는 대상 학기에서 바로 앞 정규학기부터 거슬러 올라가며 휴학만 건너뛰고, 행이 없거나 성적이 빈 학기를 만나면 unknown',
  })
  state: string;

  @ApiProperty({
    example: '직전학기(2026-1) 평점 3.2 < 기준 3.5',
    description: '학생용 한 줄 사유',
  })
  reason: string;

  @ApiProperty({ type: EvidenceDto, nullable: true })
  evidence: EvidenceDto | null;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      '레코드 조건의 기준값 (evidence 제외, 최종학년·5년제 override 반영한 실효값). 예: gpa {term, min, scale}, income {basis, max}. client_side 조건은 브라우저가 이 값으로 최종 판정한다. 여부를 몰라 기준이 갈려 unknown 인 조건에는 없다.',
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

export class DuplicateReasonDto {
  @ApiProperty({
    example: 'tuition_cap_difference',
    description: '규칙 타입 (규칙이 없으면 none)',
  })
  rule: string;

  @ApiProperty({ enum: DUPLICATE_EFFECTS })
  effect: string;

  @ApiProperty({ description: '학생용 한 줄 사유' })
  text: string;

  @ApiProperty({ type: EvidenceDto, nullable: true })
  evidence: EvidenceDto | null;
}

export class AffectsExistingDto {
  @ApiProperty()
  receiptName: string;

  @ApiProperty({ format: 'uuid' })
  scholarshipId: string;

  @ApiProperty({ enum: ['canceled', 'reduced', 'unknown'] })
  effect: string;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description: 'reduced 일 때 줄어든 예상 금액 (모르면 null)',
  })
  expectedAmountKrw?: number | null;

  @ApiProperty()
  text: string;

  @ApiProperty({ type: EvidenceDto, nullable: true })
  evidence: EvidenceDto | null;
}

export class DuplicateDto {
  @ApiProperty({
    enum: DUPLICATE_EFFECTS,
    description:
      '지원하려는 공고 쪽 결과. conflict → 최종 ineligible, unknown → check_needed. reduced·affectsExisting 은 판정을 바꾸지 않고 경고로만 쓴다.',
  })
  result: string;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description:
      'reduced 일 때 예상 금액 (등록금을 모르면 null = 줄어들 수 있음)',
  })
  expectedAmountKrw?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description: 'reduced 일 때 원래 금액',
  })
  originalAmountKrw?: number | null;

  @ApiProperty({
    type: [DuplicateReasonDto],
    description: '이 공고의 규칙별 근거',
  })
  reasons: DuplicateReasonDto[];

  @ApiProperty({
    type: [AffectsExistingDto],
    description: '이미 받는 장학금(서비스 공고) 쪽 영향',
  })
  affectsExisting: AffectsExistingDto[];
}

export class TrackJudgmentDto {
  @ApiProperty({ description: 'tracks 배열 인덱스' })
  track: number;

  @ApiPropertyOptional()
  name?: string;

  @ApiProperty({ enum: JUDGMENT_RESULTS })
  result: string;

  @ApiPropertyOptional({
    description:
      '중복수혜(conflict·unknown)가 이 유형의 result 를 정한 경우의 사유',
  })
  reason?: string;

  @ApiProperty({ type: DuplicateDto })
  duplicate: DuplicateDto;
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

  @ApiPropertyOptional({
    type: [TrackJudgmentDto],
    description: 'track_selection = one_of 일 때만',
  })
  byTrack?: TrackJudgmentDto[];

  @ApiProperty({
    type: DuplicateDto,
    description: '대표 유형의 중복수혜 판정 (one_of 는 가장 좋은 결과의 유형)',
  })
  duplicate: DuplicateDto;

  @ApiProperty()
  deadlinePassed: boolean;
}

export class ConditionSummaryDto {
  @ApiProperty({ example: 'conditions[3].any_of[0][1]' })
  path: string;

  @ApiProperty({ example: 'gpa' })
  type: string;

  @ApiProperty({ enum: CONDITION_STATES })
  state: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'client_side 조건의 실효 기준값 (그 외 조건의 기준값은 JDG-2)',
  })
  criteria?: Record<string, unknown>;
}

export class DuplicateSummaryDto {
  @ApiProperty({ enum: DUPLICATE_EFFECTS })
  result: string;

  @ApiProperty({
    description: '이미 받는 장학금 쪽 영향 개수 (목록은 개수만, 내용은 JDG-2)',
  })
  affectsExistingCount: number;
}

export class TrackSummaryDto {
  @ApiProperty()
  track: number;

  @ApiPropertyOptional()
  name?: string;

  @ApiProperty({ enum: JUDGMENT_RESULTS })
  result: string;

  @ApiProperty({ type: DuplicateSummaryDto })
  duplicate: DuplicateSummaryDto;
}

export class JudgmentSummaryDto {
  @ApiProperty({ format: 'uuid', description: 'notices.id' })
  scholarshipId: string;

  @ApiProperty({ enum: JUDGMENT_RESULTS })
  result: string;

  @ApiProperty({
    type: [ConditionSummaryDto],
    description:
      '근거 문장(reason·evidence)이 없는 경량 조건 목록. any_of 묶음 행 뒤에 멤버 행이 이어진다. 프론트는 any_of 를 항상 멤버 행으로 다시 합성한다.',
  })
  conditions: ConditionSummaryDto[];

  @ApiProperty({ description: 'self_checks 개수 (문장은 JDG-2)' })
  selfChecksCount: number;

  @ApiProperty({ description: 'unparsed 개수 (문장은 JDG-2)' })
  unparsedCount: number;

  @ApiPropertyOptional({
    type: [TrackSummaryDto],
    description: 'track_selection = one_of 일 때만',
  })
  byTrack?: TrackSummaryDto[];

  @ApiProperty({ type: DuplicateSummaryDto })
  duplicate: DuplicateSummaryDto;

  @ApiProperty()
  deadlinePassed: boolean;
}

export class JudgmentListDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: '판정에 쓴 프로필의 마지막 저장 시각',
  })
  profileUpdatedAt: string;

  @ApiProperty({
    type: [JudgmentSummaryDto],
    description: '경량 판정. 근거·사유 문장은 JDG-2',
  })
  items: JudgmentSummaryDto[];
}
