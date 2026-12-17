import {
  blankEnrolledTerms,
  findRecentTerms,
  gradeAtTerm,
  gradedAllTerms,
  gradedRegularTerms,
  hasDuplicateRegularTerm,
  referenceTerm,
  specificTerm,
  termLabel,
} from './terms.js';
import type {
  ConditionBase,
  ConditionState,
  Department,
  DepartmentIndex,
  JudgeContext,
  ProfileInput,
  RecordInput,
  Region,
  TermGrade,
} from './types.js';

export interface Outcome {
  state: ConditionState;
  reason: string;
  criteria?: Record<string, unknown>;
  /** override 로 기준이 갈려 기준값을 정할 수 없음 */
  noCriteria?: true;
}

interface Env {
  profile: ProfileInput;
  target: RecordInput['target_term'];
  ctx: JudgeContext;
}

const met = (reason: string): Outcome => ({ state: 'met', reason });
const unmet = (reason: string): Outcome => ({ state: 'unmet', reason });
const unknown = (reason: string): Outcome => ({ state: 'unknown', reason });
const DUPLICATE_TERM_REASON = '같은 학기의 정규학기 성적이 중복 입력되어 판정할 수 없습니다';
const NO_TARGET_REASON = '공고 대상 학기를 알 수 없어 학기 기준 성적을 판정할 수 없습니다';
const fmt = (n: number): string => String(Math.round(n * 100) / 100);

/** 세종대 고정값 (university 조건 비교용) */
const SEJONG = { types: ['four_year'], sido: '서울' } as const;

/** 레코드 조건의 기준값: type·evidence·overrides 를 뺀 나머지 필드 */
function baseCriteria(c: ConditionBase): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) {
    if (
      k !== 'type' &&
      k !== 'evidence' &&
      k !== 'overrides' &&
      v !== undefined
    )
      out[k] = v;
  }
  return out;
}

export function evaluateCondition(c: ConditionBase, env: Env): Outcome {
  const o = evaluateRaw(c, env);
  if (o.criteria) return o;
  // override 로 기준이 갈려 정할 수 없는 조건(unknown)은 기준값도 내리지 않는다
  if (o.noCriteria) return o;
  return { ...o, criteria: baseCriteria(c) };
}

function evaluateRaw(c: ConditionBase, env: Env): Outcome {
  switch (c.type) {
    case 'income':
      return withOverrides(
        c,
        env,
        (x) => ({
          state: 'client_side',
          reason: '소득 조건은 이 기기에서만 확인할 수 있어 브라우저에서 판정합니다',
          criteria: pick(x, ['basis', 'max']),
        }),
        '최종학년/학과 정보가 없어 소득 기준을 정할 수 없음',
      );
    case 'special_status':
      return withOverrides(
        c,
        env,
        (x) => ({
          state: 'client_side',
          reason: '특수 자격 조건은 이 기기에서만 확인할 수 있어 브라우저에서 판정합니다',
          criteria: pick(x, ['any_of']),
        }),
        '최종학년/학과 정보가 없어 특수 자격 기준을 정할 수 없음',
      );
    case 'enrollment':
      return withOverrides(c, env, (x) => enrollment(x, env));
    case 'grade_level':
      return withOverrides(c, env, (x) => gradeLevel(x, env));
    case 'completed_semesters':
      return withOverrides(c, env, (x) => completedSemesters(x, env));
    case 'department':
      return department(c, env);
    case 'gpa':
      return withOverrides(c, env, (x) => metric(x, env, GPA));
    case 'percentile_score':
      return withOverrides(c, env, (x) => metric(x, env, PERCENTILE));
    case 'credits':
      return withOverrides(c, env, (x) =>
        metric(x, env, x.scope === 'graded_only' ? GRADED_CREDITS : CREDITS),
      );
    case 'residence':
      return residence(c, env);
    case 'age':
      return withOverrides(c, env, (x) => age(x, env));
    case 'university':
      return university(c);
    default:
      return unknown(`지원하지 않는 조건 유형(${String(c.type)})이라 확인이 필요합니다`);
  }
}

function pick(c: ConditionBase, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (c[k] !== undefined) out[k] = c[k];
  return out;
}

// --- overrides (final_year · five_year) ---

/** 주전공 수업연한 5년 여부. 학과 코드가 없거나 목록에 없으면 undefined (모름). */
function fiveYearKnown(env: Env): boolean | undefined {
  const code = env.profile.departments?.[0];
  if (code === undefined) return undefined;
  const dep = env.ctx.departments.get(code);
  return dep === undefined ? undefined : dep.program_years === 5;
}

/**
 * 최종학년·5년제 여부로 기준이 달라지는 조건. 여부를 모르면 가능한 경우를 모두 평가해
 * 결과(상태·기준값)가 하나로 모이지 않을 때 unknown 으로 둔다.
 * 적용 순서: five_year → final_year (final_year 가 뒤에서 덮어씀).
 */
function withOverrides(
  c: ConditionBase,
  env: Env,
  evaluate: (c: ConditionBase) => Outcome,
  ambiguousReason = '최종학년 여부 또는 학과 정보를 알 수 없어 판정할 수 없습니다 (기준이 달라짐)',
): Outcome {
  const ov = c.overrides;
  if (!ov) return evaluate(c);
  const options = (has: boolean, known: boolean | undefined): boolean[] =>
    !has ? [false] : known === undefined ? [false, true] : [known];
  const fiveOpts = options(ov.five_year !== undefined, fiveYearKnown(env));
  const finalOpts = options(ov.final_year !== undefined, env.profile.is_final_year);
  const outcomes: Outcome[] = [];
  for (const five of fiveOpts) {
    for (const fin of finalOpts) {
      let effective: ConditionBase = c;
      if (five && ov.five_year) effective = { ...effective, ...ov.five_year };
      if (fin && ov.final_year) effective = { ...effective, ...ov.final_year };
      const o = evaluate(effective);
      outcomes.push(
        o.criteria ? o : { ...o, criteria: baseCriteria(effective) },
      );
    }
  }
  const first = outcomes[0];
  const sameState = outcomes.every((o) => o.state === first.state);
  const sameCriteria = outcomes.every((o) => JSON.stringify(o.criteria) === JSON.stringify(first.criteria));
  // client_side 는 기준값이 갈리면 브라우저가 판정할 수 없어 unknown. 그 외는 상태가 같으면 확정하되 기준값은 내리지 않는다.
  if (sameState && sameCriteria) return first;
  if (sameState && first.state !== 'client_side') {
    const { criteria: _omit, ...rest } = first;
    return { ...rest, noCriteria: true };
  }
  return { ...unknown(ambiguousReason), noCriteria: true };
}

// --- 학적 ---

const STATUS_NAME: Record<string, string> = {
  enrolled: '재학',
  on_leave: '휴학',
  graduating: '졸업예정',
  exceeded_term: '수업연한 초과',
};

function enrollment(c: ConditionBase, env: Env): Outcome {
  const status = env.profile.enrollment_status;
  const allowed = (c.statuses as string[] | undefined) ?? [];
  if (!status) return unknown('재학 상태가 입력되지 않았습니다');
  const names = allowed.map((s) => STATUS_NAME[s] ?? s).join('·');
  if (!allowed.includes(status)) {
    return unmet(`재학 상태 ${STATUS_NAME[status] ?? status} (조건: ${names})`);
  }
  if (c.within_regular_semesters === true) {
    const within = env.profile.within_regular_semesters;
    if (within === undefined) return unknown('정규학기 이내 여부가 입력되지 않았습니다');
    if (!within) return unmet('정규학기를 초과하여 조건에 맞지 않습니다');
    return met(`재학 상태 ${STATUS_NAME[status] ?? status}, 정규학기 이내`);
  }
  return met(`재학 상태 ${STATUS_NAME[status] ?? status} (조건: ${names})`);
}

// 프로필 grade_level 은 기준 학기 R(프로필 최근 학기의 다음 정규학기)의 학년이다.
// 공고 대상 학기 T 의 학년 = grade_level + (R 다음부터 T 까지의 1학기 수). basis(current·next_term) 모두 T 시점 학년.
function gradeLevel(c: ConditionBase, env: Env): Outcome {
  const level = env.profile.grade_level;
  if (level === undefined) return unknown('학년이 입력되지 않았습니다');
  if (!env.target) return unknown('공고 대상 학기를 알 수 없어 학년을 판정할 수 없습니다');
  if (hasDuplicateRegularTerm(env.profile)) return unknown(DUPLICATE_TERM_REASON);
  const ref = referenceTerm(env.profile);
  if (!ref) return unknown('학기 정보가 없어 학년의 기준 학기를 알 수 없습니다');
  const values = (c.values as number[] | undefined) ?? [];
  const effective = gradeAtTerm(level, ref, env.target);
  const label = `${termLabel(env.target)}학기 기준 ${effective}학년`;
  const want = `${values.join('·')}학년`;
  return values.includes(effective) ? met(`${label} (조건: ${want})`) : unmet(`${label} (조건: ${want})`);
}

function completedSemesters(c: ConditionBase, env: Env): Outcome {
  const n = env.profile.completed_semesters;
  if (n === undefined) return unknown('이수 학기 수가 입력되지 않았습니다');
  const min = c.min as number | undefined;
  const max = c.max as number | undefined;
  const range = [min !== undefined ? `${min}학기 이상` : '', max !== undefined ? `${max}학기 이하` : '']
    .filter(Boolean)
    .join(' ');
  const ok = (min === undefined || n >= min) && (max === undefined || n <= max);
  return ok ? met(`이수 ${n}학기 (조건: ${range})`) : unmet(`이수 ${n}학기 (조건: ${range})`);
}

// --- 학과 ---

const FIELD_NAME: Record<string, string> = {
  humanities: '인문',
  social: '사회',
  natural: '자연과학',
  engineering: '공학',
  arts_sports: '예체능',
  medical: '의학',
  education: '교육',
};

function department(c: ConditionBase, env: Env): Outcome {
  const codes = env.profile.departments ?? [];
  if (codes.length === 0) return unknown('학과가 입력되지 않았습니다');
  const include = (c.include as string[] | undefined) ?? [];
  const fields = (c.fields as string[] | undefined) ?? [];
  const index: DepartmentIndex = env.ctx.departments;
  const want = [
    ...include.map((code) => index.get(code)?.name ?? code),
    ...fields.map((f) => `${FIELD_NAME[f] ?? f}계열`),
  ].join('·');
  let unresolved = false;
  for (const code of codes) {
    const dep: Department | undefined = index.get(code);
    if (include.includes(code)) return met(`${dep?.name ?? code} (조건: ${want})`);
    if (!dep) {
      unresolved = true;
      continue;
    }
    if (dep.field && fields.includes(dep.field)) {
      return met(`${dep.name}(${FIELD_NAME[dep.field] ?? dep.field}계열) (조건: ${want})`);
    }
    // 계열을 알 수 없는 학과는 계열 조건에 대해 판단할 수 없다
    if (!dep.field && fields.length > 0) unresolved = true;
  }
  if (unresolved) return unknown(`학과 정보를 확인할 수 없어 판정할 수 없습니다 (조건: ${want})`);
  const names = codes.map((code) => index.get(code)?.name ?? code).join('·');
  return unmet(`${names}은(는) 대상 학과가 아닙니다 (조건: ${want})`);
}

// --- 성적 (gpa · percentile_score · credits) ---

interface Metric {
  name: string;
  unit: string;
  of: (t: TermGrade) => number | undefined;
  /** 학기 값에서 누적 값을 만드는 방법 */
  cumulative: 'weighted' | 'sum';
  profileCumulative?: (p: ProfileInput) => number | undefined;
}

const creditWeight = (t: TermGrade): number | undefined => t.graded_credits ?? t.credits;

const GPA: Metric = {
  name: '평점',
  unit: '',
  of: (t) => t.gpa,
  cumulative: 'weighted',
  profileCumulative: (p) => p.cumulative?.gpa,
};
const PERCENTILE: Metric = {
  name: '백분율 점수',
  unit: '점',
  of: (t) => t.percentile,
  cumulative: 'weighted',
  profileCumulative: (p) => p.cumulative?.percentile,
};
const CREDITS: Metric = { name: '취득학점', unit: '학점', of: (t) => t.credits, cumulative: 'sum' };
const GRADED_CREDITS: Metric = {
  name: 'P/NP 제외 취득학점',
  unit: '학점',
  of: (t) => t.graded_credits,
  cumulative: 'sum',
};

function metric(c: ConditionBase, env: Env, m: Metric): Outcome {
  const min = c.min as number;
  const term = c.term as string;
  const show = (v: number) => `${fmt(v)}${m.unit}`;
  const compare = (label: string, v: number): Outcome =>
    v >= min
      ? met(`${label} ${m.name} ${show(v)} ≥ 기준 ${show(min)}`)
      : unmet(`${label} ${m.name} ${show(v)} < 기준 ${show(min)}`);
  const missing = (label: string) => unknown(`${label} ${m.name}이(가) 입력되지 않아 판정할 수 없습니다`);

  if (hasDuplicateRegularTerm(env.profile)) return unknown(DUPLICATE_TERM_REASON);
  switch (term) {
    case 'prev':
    case 'prev2': {
      if (!env.target) return unknown(NO_TARGET_REASON);
      const name = term === 'prev' ? '직전학기' : '직직전학기';
      const recent = findRecentTerms(env.profile, env.target, term === 'prev' ? 1 : 2);
      const r = recent[term === 'prev' ? 0 : 1];
      if ('missing' in r) {
        return unknown(`${name} 판정에 필요한 ${r.missing}학기 성적이 입력되지 않아 판정할 수 없습니다`);
      }
      const label = `${name}(${termLabel(r.term)})`;
      const v = m.of(r.term);
      return v === undefined ? missing(label) : compare(label, v);
    }
    case 'specific': {
      const year = c.year as number;
      const semester = c.semester as number;
      const label = `${year}-${semester}학기`;
      const t = specificTerm(env.profile, year, semester);
      const v = t ? m.of(t) : undefined;
      return v === undefined ? missing(label) : compare(label, v);
    }
    case 'cumulative':
      if (!env.target) return unknown(NO_TARGET_REASON);
      return cumulative(env, m, compare, missing);
    case 'each_regular':
      if (!env.target) return unknown(NO_TARGET_REASON);
      return eachRegular(env, m, min, show, env.target);
    default:
      return unknown(`지원하지 않는 학기 기준(${term})이라 확인이 필요합니다`);
  }
}

// 이수 학기 수만큼 정규학기 성적이 입력돼 있으면 학기 목록이 완전하다고 본다.
function termsComplete(env: Env): boolean {
  const n = env.profile.completed_semesters;
  return n !== undefined && gradedRegularTerms(env.profile, env.target).length >= n;
}

// 누적: 학기 목록이 완전하면 학기 값으로 계산 (원성적 기준, 계절학기 포함), 아니면 학생이 입력한 누적값.
function cumulative(
  env: Env,
  m: Metric,
  compare: (label: string, v: number) => Outcome,
  missing: (label: string) => Outcome,
): Outcome {
  const label = '전체학기';
  const terms = gradedAllTerms(env.profile, env.target);
  const complete = termsComplete(env);
  if (m.cumulative === 'sum') {
    const values = terms.map(m.of);
    if (values.some((v) => v === undefined)) {
      return missing(label);
    }
    const sum = (values as number[]).reduce((a, b) => a + b, 0);
    const outcome = compare(label, sum);
    // 학기 목록이 불완전하면 합계가 실제보다 작을 수 있다
    if (outcome.state === 'unmet' && !complete) {
      return unknown(`${label} ${m.name} 합계 ${fmt(sum)}${m.unit}이지만 일부 학기가 입력되지 않아 판정할 수 없습니다`);
    }
    return outcome;
  }
  if (complete && terms.length > 0) {
    let weighted = 0;
    let total = 0;
    let ok = true;
    for (const t of terms) {
      const v = m.of(t);
      const w = creditWeight(t);
      if (v === undefined || w === undefined) {
        ok = false;
        break;
      }
      weighted += v * w;
      total += w;
    }
    if (ok && total > 0) return compare(label, weighted / total);
  }
  const entered = m.profileCumulative?.(env.profile);
  return entered === undefined ? missing(label) : compare(label, entered);
}

function eachRegular(
  env: Env,
  m: Metric,
  min: number,
  show: (v: number) => string,
  target: { year: number; semester: number },
): Outcome {
  const terms = gradedRegularTerms(env.profile, env.target);
  if (terms.length === 0) return unknown(`정규학기 성적이 입력되지 않아 판정할 수 없습니다`);
  const sorted = [...terms].reverse();
  const bad = sorted.find((t) => m.of(t) !== undefined && (m.of(t) as number) < min);
  if (bad) {
    return unmet(`${termLabel(bad)}학기 ${m.name} ${show(m.of(bad) as number)} < 매 정규학기 기준 ${show(min)}`);
  }
  const emptyRow = blankEnrolledTerms(env.profile, target)[0];
  if (emptyRow) return unknown(`${emptyRow}학기 성적이 입력되지 않아 판정할 수 없습니다`);
  const blank = sorted.find((t) => m.of(t) === undefined);
  if (blank) return unknown(`${termLabel(blank)}학기 ${m.name}이(가) 입력되지 않아 판정할 수 없습니다`);
  const n = env.profile.completed_semesters;
  if (n !== undefined && terms.length < n) {
    return unknown(`일부 정규학기(${terms.length}/${n}학기만 입력)의 ${m.name}이(가) 없어 판정할 수 없습니다`);
  }
  if (n === undefined) {
    return unknown('이수 학기 수를 알 수 없어 모든 정규학기를 확인할 수 없습니다');
  }
  return met(`매 정규학기 ${m.name}이(가) 기준 ${show(min)} 이상 (${terms.length}학기 확인)`);
}

// --- 거주지 · 나이 · 대학 ---

const SIDO_ALIAS: Record<string, string> = {
  서울특별시: '서울', 부산광역시: '부산', 대구광역시: '대구', 인천광역시: '인천',
  광주광역시: '광주', 대전광역시: '대전', 울산광역시: '울산', 세종특별자치시: '세종',
  경기도: '경기', 강원도: '강원', 강원특별자치도: '강원', 충청북도: '충북', 충청남도: '충남',
  전라북도: '전북', 전북특별자치도: '전북', 전라남도: '전남', 경상북도: '경북', 경상남도: '경남',
  제주특별자치도: '제주',
};
const sido = (s: string): string => SIDO_ALIAS[s.trim()] ?? s.trim();
const regionName = (r: Region): string => (r.sigungu ? `${r.sido} ${r.sigungu}` : r.sido);

const BASIS_NAME: Record<string, string> = { student: '거주지', guardian: '보호자 거주지', high_school: '출신 고교 지역' };

function residence(c: ConditionBase, env: Env): Outcome {
  const basis = (c.basis as string | undefined) ?? 'student';
  const mine =
    basis === 'guardian'
      ? env.profile.guardian_residence
      : basis === 'high_school'
        ? env.profile.high_school_region
        : env.profile.residence;
  const name = BASIS_NAME[basis] ?? '거주지';
  const regions = (c.regions as Region[] | undefined) ?? [];
  const want = regions.map(regionName).join('·');
  const minYears = c.min_years as number | undefined;
  if (!mine) return unknown(`${name}가 입력되지 않았습니다`);
  let sigunguUnknown = false;
  for (const r of regions) {
    if (sido(r.sido) !== sido(mine.sido)) continue;
    if (!r.sigungu) {
      return minYears !== undefined
        ? unknown(`${name} ${regionName(mine)}는 조건 지역이지만 거주 기간(${minYears}년 이상)을 확인할 수 없습니다`)
        : met(`${name} ${regionName(mine)} (조건: ${want})`);
    }
    if (!mine.sigungu) {
      sigunguUnknown = true;
    } else if (mine.sigungu === r.sigungu) {
      return minYears !== undefined
        ? unknown(`${name} ${regionName(mine)}는 조건 지역이지만 거주 기간(${minYears}년 이상)을 확인할 수 없습니다`)
        : met(`${name} ${regionName(mine)} (조건: ${want})`);
    }
  }
  if (sigunguUnknown) return unknown(`${name}의 시·군·구가 입력되지 않아 판정할 수 없습니다 (조건: ${want})`);
  return unmet(`${name} ${regionName(mine)} (조건: ${want})`);
}

// 연 나이(올해 - 출생연도)와 만 나이(그보다 1 적을 수 있음) 모두 범위 안이면 met, 모두 밖이면 unmet, 걸치면 unknown.
function age(c: ConditionBase, env: Env): Outcome {
  const birth = env.profile.birth_year;
  if (birth === undefined) return unknown('출생연도가 입력되지 않았습니다');
  const seoulNow = new Date(env.ctx.now.getTime() + 9 * 3600_000);
  const year = seoulNow.getUTCFullYear() - birth;
  const min = c.min as number | undefined;
  const max = c.max as number | undefined;
  const inRange = (a: number) => (min === undefined || a >= min) && (max === undefined || a <= max);
  const range = [min !== undefined ? `${min}세 이상` : '', max !== undefined ? `${max}세 이하` : '']
    .filter(Boolean)
    .join(' ');
  const [lo, hi] = [year - 1, year];
  if (inRange(lo) && inRange(hi)) return met(`나이 ${lo}~${hi}세 (조건: ${range})`);
  if (!inRange(lo) && !inRange(hi)) return unmet(`나이 ${lo}~${hi}세 (조건: ${range})`);
  return unknown(`생일에 따라 나이가 ${lo}세 또는 ${hi}세라 판정할 수 없습니다 (조건: ${range})`);
}

const TYPE_NAME: Record<string, string> = {
  four_year: '4년제',
  junior_college: '전문대',
  graduate: '대학원',
  cyber: '사이버대',
};

function university(c: ConditionBase): Outcome {
  const types = c.types as string[] | undefined;
  const regions = c.regions as string[] | undefined;
  const want = [
    ...(types ?? []).map((t) => TYPE_NAME[t] ?? t),
    ...(regions ?? []).map((r) => `${r} 소재`),
  ].join(' ');
  if (types && !types.some((t) => SEJONG.types.includes(t as 'four_year'))) {
    return unmet(`세종대학교는 4년제 대학입니다 (조건: ${want})`);
  }
  if (regions && !regions.some((r) => sido(r) === SEJONG.sido)) {
    return unmet(`세종대학교는 서울 소재 대학입니다 (조건: ${want})`);
  }
  return met(`세종대학교(4년제, 서울) (조건: ${want})`);
}
