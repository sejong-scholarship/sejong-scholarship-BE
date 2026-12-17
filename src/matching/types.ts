// 자격요건 판정 엔진의 입출력 타입. Nest·Prisma에 의존하지 않는다.
// 입력 형태는 eligibility-schema-v1.md (레코드)와 profile.v1.schema.json (프로필, snake_case).

export type ConditionState = 'met' | 'unmet' | 'unknown' | 'client_side';
export type JudgmentResult = 'eligible' | 'check_needed' | 'ineligible' | 'needs_client';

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
  // receipts 는 중복수혜 판정(4주차) 전까지 "비어 있는지"만 본다 (judge.ts 중복수혜 보호).
  receipts?: unknown[];
}

// --- 레코드 (스키마 v1에서 판정에 쓰는 부분) ---
export type TermSpec = 'prev' | 'prev2' | 'cumulative' | 'each_regular' | 'specific';

export interface ConditionBase {
  type: string;
  evidence?: Evidence;
  overrides?: { final_year?: Record<string, unknown>; five_year?: Record<string, unknown> };
  [key: string]: unknown;
}

export interface AnyOfCondition {
  any_of: ConditionBase[][];
  evidence?: Evidence;
}

export type RecordCondition = ConditionBase | AnyOfCondition;

export interface RecordInput {
  notice_type?: string;
  target_term?: { year: number; semester: 1 | 2 };
  track_selection?: 'single' | 'one_of';
  tracks?: Array<{ name?: string; duplicate_rules?: Array<{ type?: string }> }>;
  schedule?: Array<{ step?: string; start?: string; end?: string; is_deadline?: boolean }>;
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
  /** client_side 조건의 기준값. 브라우저가 이 값으로 최종 판정한다. */
  criteria?: Record<string, unknown>;
}

export interface TrackJudgment {
  track: number;
  name?: string;
  result: JudgmentResult;
  /** 조건 판정 결과를 서버가 낮춘 사유 (중복수혜 확인 필요) */
  reason?: string;
  /** 수혜 이력이 있고 이 유형에 allowed 가 아닌 중복 규칙이 있어 중복수혜 확인이 남음 */
  duplicatePending: boolean;
}

export interface Judgment {
  scholarshipId: string;
  result: JudgmentResult;
  conditions: ConditionJudgment[];
  selfChecks: Array<{ text: string; evidence: Evidence | null }>;
  unparsed: Array<{ text: string; evidence: Evidence | null }>;
  byTrack?: TrackJudgment[];
  /** result 를 조건 판정보다 낮춘 사유. 없으면 조건 판정 그대로 */
  resultReason?: string;
  /** 중복수혜 확인이 남음 (대표 결과 기준). 브라우저가 최종 합성 결과 eligible 이면 check_needed 로 낮춘다. */
  duplicatePending: boolean;
  deadlinePassed: boolean;
}

/** JDG-1 목록용 경량 조건: 근거 문장(reason·evidence)을 뺀다. */
export type ConditionSummary = Pick<ConditionJudgment, 'path' | 'type' | 'state' | 'criteria'>;

/** JDG-1 목록 항목: selfChecks·unparsed 는 개수만, 문장·근거는 JDG-2 에서만 내린다. */
export interface JudgmentSummary {
  scholarshipId: string;
  result: JudgmentResult;
  conditions: ConditionSummary[];
  selfChecksCount: number;
  unparsedCount: number;
  byTrack?: Array<Pick<TrackJudgment, 'track' | 'name' | 'result' | 'duplicatePending'>>;
  duplicatePending: boolean;
  deadlinePassed: boolean;
}

export interface JudgeContext {
  /** 기준 시각. 나이·마감 판정에 쓴다 (주입 가능한 시계). */
  now: Date;
  departments: DepartmentIndex;
}
