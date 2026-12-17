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

  @ApiProperty({ example: '직전학기(2026-1) 평점 3.2 < 기준 3.5', description: '학생용 한 줄 사유' })
  reason: string;

  @ApiProperty({ type: EvidenceDto, nullable: true })
  evidence: EvidenceDto | null;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description:
      'client_side 조건의 기준값. income: {basis, max}, special_status: {any_of}. 서버가 최종학년·5년제 override 를 반영한 실효 기준값이며, 여부를 몰라 기준이 갈리면 client_side 가 아니라 unknown 이다. 브라우저가 이 값으로 최종 판정한다. (계약 추가 필드)',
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

  @ApiPropertyOptional({ description: '이 유형의 result 를 낮춘 사유 (중복수혜 확인 필요)' })
  reason?: string;

  @ApiProperty({ description: '수혜 이력이 있고 이 유형에 allowed 가 아닌 중복 규칙이 있음' })
  duplicatePending: boolean;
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

  @ApiPropertyOptional({
    description:
      'result 를 조건 판정보다 낮춘 사유 (중복수혜 판정 전 보호: 수혜 내역이 있고 allowed 가 아닌 중복 규칙이 있으면 eligible → check_needed). 없으면 조건 판정 그대로. (계약 추가 필드)',
    example: '수혜 중인 장학금과의 중복수혜 여부 확인 필요',
  })
  resultReason?: string;

  @ApiProperty({
    description:
      '중복수혜 확인이 남음: 프로필에 수혜 이력이 있고 대표 결과 유형에 allowed 가 아닌 중복 규칙이 있다. 서버는 eligible 만 check_needed 로 낮추므로, 브라우저가 client_side 를 마저 판정해 최종 eligible 이 되면 duplicatePending 일 때 check_needed 로 낮춘다.',
  })
  duplicatePending: boolean;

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

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'client_side 조건의 실효 기준값' })
  criteria?: Record<string, unknown>;
}

export class TrackSummaryDto {
  @ApiProperty()
  track: number;

  @ApiPropertyOptional()
  name?: string;

  @ApiProperty({ enum: JUDGMENT_RESULTS })
  result: string;

  @ApiProperty()
  duplicatePending: boolean;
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

  @ApiPropertyOptional({ type: [TrackSummaryDto], description: 'track_selection = one_of 일 때만' })
  byTrack?: TrackSummaryDto[];

  @ApiProperty({
    description:
      '중복수혜 확인이 남음: 프로필에 수혜 이력이 있고 대표 결과 유형에 allowed 가 아닌 중복 규칙이 있다. 서버는 eligible 만 check_needed 로 낮추므로, 브라우저가 client_side 를 마저 판정해 최종 eligible 이 되면 duplicatePending 일 때 check_needed 로 낮춘다.',
  })
  duplicatePending: boolean;

  @ApiProperty()
  deadlinePassed: boolean;
}

export class JudgmentListDto {
  @ApiProperty({ type: String, format: 'date-time', description: '판정에 쓴 프로필의 마지막 저장 시각' })
  profileUpdatedAt: string;

  @ApiProperty({ type: [JudgmentSummaryDto], description: '경량 판정. 근거·사유 문장은 JDG-2' })
  items: JudgmentSummaryDto[];
}
