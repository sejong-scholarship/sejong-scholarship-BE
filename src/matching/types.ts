// 자격요건 판정 엔진의 입출력 타입. Nest·Prisma에 의존하지 않는다.
import type { PublishedRecord } from './duplicate.js';
// 입력 형태는 eligibility-schema-v1.md (레코드)와 profile.v1.schema.json (프로필, snake_case).

export type ConditionState = 'met' | 'unmet' | 'unknown' | 'client_side';
export type JudgmentResult =
  'eligible' | 'check_needed' | 'ineligible' | 'needs_client';

export interface Evidence {
  quote: string;
  source_field?: string;
}

// --- 프로필 ---
export interface Region {
  sido: string;
  sigungu?: string;
}

export interface TermGrade {
  year: number;
  semester: 1 | 2;
  status: 'enrolled' | 'on_leave';
  gpa?: number;
  percentile?: number;
  credits?: number;
  graded_credits?: number;
  regular: boolean;
}

export interface ProfileInput {
  enrollment_status?: 'enrolled' | 'on_leave' | 'graduating' | 'exceeded_term';
  grade_level?: number;
  completed_semesters?: number;
  is_final_year?: boolean;
  within_regular_semesters?: boolean;
  departments?: string[];
  birth_year?: number;
  residence?: Region;
  guardian_residence?: Region;
  high_school_region?: Region;
  terms?: TermGrade[];
  cumulative?: { gpa?: number; percentile?: number };
  receipts?: Receipt[];
  /** 등록금 (원). 중복수혜 차액 계산용. 없으면 모름. */
  tuition_krw?: number;
}

export type Nature = 'tuition' | 'living' | 'mixed' | 'unknown';

/** 학생이 이미 받는 장학금 (프로필 receipts) */
export interface Receipt {
  name: string;
  scholarship_id?: string;
  term: { year: number; semester: 1 | 2 };
  nature: Nature;
  amount_krw?: number;
  coverage_ratio?: number;
}

// --- 레코드 (스키마 v1에서 판정에 쓰는 부분) ---
export type TermSpec =
  'prev' | 'prev2' | 'cumulative' | 'each_regular' | 'specific';

export interface ConditionBase {
  type: string;
  evidence?: Evidence;
  overrides?: {
    final_year?: Record<string, unknown>;
    five_year?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface AnyOfCondition {
  any_of: ConditionBase[][];
  evidence?: Evidence;
}

export type RecordCondition = ConditionBase | AnyOfCondition;

export interface DuplicateRule {
  type?: string;
  min_ratio?: number;
  names?: string[];
  max_krw?: number;
  text?: string;
  evidence?: Evidence;
}

export interface RecordTrack {
  name?: string;
  amount?: { kind?: string; value?: number };
  nature?: Nature;
  duplicate_rules?: DuplicateRule[];
  evidence?: Evidence;
}

export interface RecordInput {
  /** 장학금 이름 (exclude_if_received 이름 비교에 공고 제목과 함께 쓴다) */
  name?: string;
  notice_type?: string;
  target_term?: { year: number; semester: 1 | 2 };
  track_selection?: 'single' | 'one_of';
  tracks?: RecordTrack[];
  schedule?: Array<{
    step?: string;
    start?: string;
    end?: string;
    is_deadline?: boolean;
  }>;
  conditions?: RecordCondition[];
  self_checks?: Array<{ text: string; evidence?: Evidence }>;
  unparsed?: Array<{ text: string; evidence?: Evidence }>;
}

// --- 학과 ---
export interface Department {
  code: string;
  name: string;
  field: string | null;
  program_years: number;
  /** 포털·공고 표기 별칭 (data/departments.json). 판정에는 쓰지 않는다. */
  aliases?: readonly string[];
}

export type DepartmentIndex = ReadonlyMap<string, Department>;

// --- 출력 ---
export interface ConditionJudgment {
  /** `conditions[2]` 또는 `conditions[3].any_of[0][1]` */
  path: string;
  /** 조건 타입. any_of 묶음 자체는 `any_of` */
  type: string;
  state: ConditionState;
  /** 학생에게 보여줄 한 줄 */
  reason: string;
  evidence: Evidence | null;
  /** 레코드 조건의 기준값 (evidence 제외, 최종학년·5년제 override 반영). client_side 는 브라우저가 이 값으로 판정한다. */
  criteria?: Record<string, unknown>;
}

export type DuplicateEffect = 'ok' | 'reduced' | 'conflict' | 'unknown';

export interface DuplicateReason {
  rule: string;
  effect: DuplicateEffect;
  text: string;
  evidence: Evidence | null;
}

export interface AffectsExisting {
  receiptName: string;
  scholarshipId: string;
  effect: 'canceled' | 'reduced' | 'unknown';
  expectedAmountKrw?: number | null;
  text: string;
  evidence: Evidence | null;
}

export interface DuplicateJudgment {
  result: DuplicateEffect;
  /** reduced 일 때 예상 금액 (등록금을 모르면 null = "줄어들 수 있음") */
  expectedAmountKrw?: number | null;
  /** reduced 일 때 원래 금액 (모르면 null) */
  originalAmountKrw?: number | null;
  reasons: DuplicateReason[];
  affectsExisting: AffectsExisting[];
}

export interface TrackJudgment {
  track: number;
  name?: string;
  result: JudgmentResult;
  /** 중복수혜 판정이 이 유형의 result 를 정한 경우(conflict·unknown)의 사유 */
  reason?: string;
  duplicate: DuplicateJudgment;
}

export interface Judgment {
  scholarshipId: string;
  result: JudgmentResult;
  conditions: ConditionJudgment[];
  selfChecks: Array<{ text: string; evidence: Evidence | null }>;
  unparsed: Array<{ text: string; evidence: Evidence | null }>;
  byTrack?: TrackJudgment[];
  /** 지원하려는 공고 쪽 중복수혜 (대표 유형) */
  duplicate: DuplicateJudgment;
  deadlinePassed: boolean;
}

/** JDG-1 목록용 경량 조건: 근거 문장(reason·evidence)을 뺀다. criteria 는 client_side 만. */
export type ConditionSummary = Pick<
  ConditionJudgment,
  'path' | 'type' | 'state' | 'criteria'
>;

export interface DuplicateSummary {
  result: DuplicateEffect;
  affectsExistingCount: number;
}

/** JDG-1 목록 항목: selfChecks·unparsed 는 개수만, 문장·근거는 JDG-2 에서만 내린다. */
export interface JudgmentSummary {
  scholarshipId: string;
  result: JudgmentResult;
  conditions: ConditionSummary[];
  selfChecksCount: number;
  unparsedCount: number;
  byTrack?: Array<{
    track: number;
    name?: string;
    result: JudgmentResult;
    duplicate: DuplicateSummary;
  }>;
  duplicate: DuplicateSummary;
  deadlinePassed: boolean;
}

export interface JudgeContext {
  /** 기준 시각. 나이·마감 판정에 쓴다 (주입 가능한 시계). */
  now: Date;
  departments: DepartmentIndex;
  /** 이미 받는 장학금(scholarship_id)의 게시 레코드 조회 (양방향 중복수혜). 없으면 조회되지 않는 것으로 본다. */
  lookup?: (scholarshipId: string) => PublishedRecord | undefined;
  /** 판정 대상 공고 이름 (상대 공고의 exclude_if_received 비교용) */
  targetName?: string;
  /** 판정 대상 공고 id (수혜 이력 중 자기 자신을 제외하기 위한 값) */
  targetId?: string;
}
