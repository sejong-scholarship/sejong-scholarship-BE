import {
  indexDepartments,
  judgeRecord,
  type ConditionBase,
  type JudgmentBody,
  type ProfileInput,
  type Receipt,
  type RecordCondition,
  type RecordInput,
  type TermGrade,
} from './index.js';
import { earliestDeadline } from '../scholarships/record-summary.js';

// 판정 엔진 리뷰 수정 항목의 재현 입력 테스트. 기대값은 규칙에서 손으로 정한 값이다.
const departments = indexDepartments([
  { code: 'cs', name: '컴퓨터공학과', field: 'engineering', program_years: 4 },
  { code: 'arch', name: '건축학과', field: 'engineering', program_years: 5 },
]);
const NOW = new Date('2026-10-20T00:00:00+09:00');

const term = (year: number, semester: 1 | 2, extra: Partial<TermGrade> = {}): TermGrade => ({
  year,
  semester,
  status: 'enrolled',
  regular: true,
  ...extra,
});
const leave = (year: number, semester: 1 | 2): TermGrade => ({ year, semester, status: 'on_leave', regular: true });
const g = (gpa: number, credits = 15): Partial<TermGrade> => ({ gpa, credits, graded_credits: credits });

const profile = (extra: Partial<ProfileInput> = {}): ProfileInput => ({
  enrollment_status: 'enrolled',
  grade_level: 3,
  is_final_year: false,
  departments: ['cs'],
  terms: [term(2025, 2, g(3.0)), term(2026, 1, g(3.2))],
  ...extra,
});

function judge(
  conditions: RecordCondition[],
  p: ProfileInput = profile(),
  rec: Partial<RecordInput> = {},
): JudgmentBody {
  return judgeRecord(
    { notice_type: 'application', target_term: { year: 2026, semester: 2 }, conditions, ...rec },
    p,
    { now: NOW, departments },
  );
}
const one = (c: ConditionBase, p?: ProfileInput, rec?: Partial<RecordInput>) => judge([c], p, rec).conditions[0];

describe('C1 직전·직직전 학기 누락', () => {
  const gpa = (term_: 'prev' | 'prev2' | 'each_regular'): ConditionBase => ({ type: 'gpa', term: term_, min: 3.0 });

  it('끝 학기(2026-1) 행이 없으면 더 오래된 학기를 직전으로 쓰지 않고 unknown', () => {
    const p = profile({ terms: [term(2025, 1, g(3.2)), term(2025, 2, g(3.8))] });
    const c = one(gpa('prev'), p);
    expect(c.state).toBe('unknown');
    expect(judge([gpa('prev')], p).result).toBe('check_needed');
  });
  it('prev2 학기 행이 없으면 unknown', () => {
    const p = profile({ terms: [term(2026, 1, g(3.2))] });
    expect(one(gpa('prev'), p).state).toBe('met');
    expect(one(gpa('prev2'), p).state).toBe('unknown');
  });
  it('prev 가 unknown 이면 prev2 도 unknown (한 학기 건너뛰어 쓰지 않는다)', () => {
    const p = profile({ terms: [term(2025, 1, g(3.9)), term(2025, 2, g(3.9))] });
    expect(one(gpa('prev2'), p).state).toBe('unknown');
  });
  it('enrolled 인데 성적 값이 빈 행은 건너뛰지 않고 unknown', () => {
    const p = profile({ terms: [term(2025, 2, g(3.8)), term(2026, 1)] });
    expect(one(gpa('prev'), p).state).toBe('unknown');
    expect(one(gpa('prev2'), p).state).toBe('unknown');
  });
  it('on_leave 는 건너뛰고 그 앞 학기를 쓴다', () => {
    const p = profile({ terms: [term(2025, 1, g(3.1)), term(2025, 2, g(3.8)), leave(2026, 1)] });
    const prev = one(gpa('prev'), p);
    expect(prev.state).toBe('met');
    expect(prev.reason).toContain('2025-2');
    expect(one(gpa('prev2'), p).reason).toContain('2025-1');
  });
  it('on_leave 뒤에 행이 없으면 unknown', () => {
    const p = profile({ terms: [leave(2026, 1), term(2024, 2, g(4.0))] });
    expect(one(gpa('prev'), p).state).toBe('unknown');
  });
  it('each_regular: 빈 enrolled 행이 있으면 unknown', () => {
    const p = profile({
      completed_semesters: 2,
      terms: [term(2025, 2), term(2026, 1, g(3.2))],
    });
    expect(one(gpa('each_regular'), p).state).toBe('unknown');
  });
  it('each_regular: 값이 있는 행이 기준 미달이면 빈 행이 있어도 unmet', () => {
    const p = profile({ completed_semesters: 2, terms: [term(2025, 2), term(2026, 1, g(2.0))] });
    expect(one(gpa('each_regular'), p).state).toBe('unmet');
  });
});

describe('학년 계산 (grade_level 은 기준 학기 R 의 학년)', () => {
  const nextTerm: ConditionBase = { type: 'grade_level', values: [3], basis: 'next_term' };
  const p2 = profile({ grade_level: 2, terms: [term(2025, 2, g(3)), term(2026, 1, g(3))] }); // R = 2026-2

  it('target 2026-2 (R 와 같음): 2학년 그대로라 values [3] 은 unmet', () => {
    const c = one(nextTerm, p2);
    expect(c.state).toBe('unmet');
    expect(c.reason).toContain('2학년');
  });
  it('target 2027-1: 1학기를 한 번 지나 3학년이라 met', () => {
    expect(one(nextTerm, p2, { target_term: { year: 2027, semester: 1 } }).state).toBe('met');
  });
  it('target 2027-2: 1학기 한 번이라 여전히 3학년', () => {
    expect(one(nextTerm, p2, { target_term: { year: 2027, semester: 2 } }).state).toBe('met');
  });
  it('target 2028-1: 4학년이라 values [3] 은 unmet', () => {
    expect(one(nextTerm, p2, { target_term: { year: 2028, semester: 1 } }).state).toBe('unmet');
  });
  it('basis current 도 target_term 시점 학년으로 계산한다', () => {
    const cur: ConditionBase = { type: 'grade_level', values: [3], basis: 'current' };
    expect(one(cur, p2).state).toBe('unmet');
    expect(one(cur, p2, { target_term: { year: 2027, semester: 1 } }).state).toBe('met');
  });
  it('target 이 R 보다 이전이면 grade_level 그대로', () => {
    const cur: ConditionBase = { type: 'grade_level', values: [2], basis: 'current' };
    expect(one(cur, p2, { target_term: { year: 2025, semester: 1 } }).state).toBe('met');
  });
  it('R 은 휴학 행도 포함한 가장 최근 정규·휴학 학기의 다음 학기 (계절학기 제외)', () => {
    // 최근 학기가 2026-1 휴학 → R = 2026-2. 계절(2026-2 regular=false)은 R 계산에서 제외
    const p = profile({
      grade_level: 2,
      terms: [term(2025, 2, g(3)), leave(2026, 1), term(2026, 2, { ...g(3), regular: false })],
    });
    expect(one(nextTerm, p).state).toBe('unmet');
    expect(one(nextTerm, p, { target_term: { year: 2027, semester: 1 } }).state).toBe('met');
  });
  it('학기 목록이 비면 R 을 몰라 next_term·current 모두 unknown', () => {
    const empty = profile({ terms: [] });
    expect(one(nextTerm, empty).state).toBe('unknown');
    expect(one({ ...nextTerm, basis: 'current' }, empty).state).toBe('unknown');
  });
  it('target_term 이 없으면 학년·학기 조건은 unknown', () => {
    const rec = { target_term: undefined };
    expect(one(nextTerm, p2, rec).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'prev', min: 1 }, p2, rec).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'each_regular', min: 1 }, p2, rec).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'cumulative', min: 1 }, p2, rec).state).toBe('unknown');
  });
  it('five_year override 와 함께: 5년제는 values 를 덮어쓴다', () => {
    const c: ConditionBase = { ...nextTerm, overrides: { five_year: { values: [4] } } };
    const arch = profile({ grade_level: 3, departments: ['arch'], terms: p2.terms });
    expect(one(c, arch, { target_term: { year: 2027, semester: 1 } }).state).toBe('met'); // 3+1=4
  });
});

describe('I2 같은 정규학기 중복 행', () => {
  const dup = profile({ terms: [term(2026, 1, g(3.2)), term(2026, 1, g(2.0)), term(2025, 2, g(3.0))] });
  it('학기 관련 조건은 unknown', () => {
    expect(one({ type: 'gpa', term: 'prev', min: 3 }, dup).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'prev2', min: 3 }, dup).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'specific', year: 2026, semester: 1, min: 3 }, dup).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'each_regular', min: 3 }, dup).state).toBe('unknown');
    expect(one({ type: 'grade_level', values: [3], basis: 'current' }, dup).state).toBe('unknown');
  });
  it('계절학기(regular=false) 중복은 정규학기 중복이 아니다', () => {
    const p = profile({ terms: [term(2025, 2, g(3.0)), term(2026, 1, g(3.2)), term(2026, 1, { ...g(4), regular: false })] });
    expect(one({ type: 'gpa', term: 'prev', min: 3 }, p).state).toBe('met');
  });
});

describe('I3 age overrides', () => {
  it('final_year override 로 max 가 바뀐다', () => {
    const c: ConditionBase = { type: 'age', max: 24, overrides: { final_year: { max: 30 } } };
    const p = profile({ birth_year: 2000 }); // 25·26세
    expect(one(c, p).state).toBe('unmet');
    expect(one(c, { ...p, is_final_year: true }).state).toBe('met');
  });
  it('최종학년 여부를 모르고 결과가 갈리면 unknown', () => {
    const c: ConditionBase = { type: 'age', max: 24, overrides: { final_year: { max: 30 } } };
    const p = profile({ birth_year: 2000 });
    delete p.is_final_year;
    expect(one(c, p).state).toBe('unknown');
  });
});

describe('I4 income·special_status overrides', () => {
  const income: ConditionBase = {
    type: 'income',
    basis: 'kosaf_bracket',
    max: 8,
    overrides: { final_year: { max: 9 }, five_year: { max: 10 } },
  };
  it('실효 기준값을 criteria 로 내린다', () => {
    expect(one(income, profile()).criteria).toEqual({ basis: 'kosaf_bracket', max: 8 });
    expect(one(income, profile({ is_final_year: true })).criteria).toEqual({ basis: 'kosaf_bracket', max: 9 });
    expect(one(income, profile({ departments: ['arch'] })).criteria).toEqual({ basis: 'kosaf_bracket', max: 10 });
    // final_year 가 five_year 를 덮어쓴다 (조건 평가 순서와 같음)
    expect(one(income, profile({ departments: ['arch'], is_final_year: true })).criteria).toEqual({
      basis: 'kosaf_bracket',
      max: 9,
    });
  });
  it('최종학년 여부를 몰라 기준값이 갈리면 client_side 가 아니라 unknown', () => {
    const p = profile();
    delete p.is_final_year;
    const c = one(income, p);
    expect(c.state).toBe('unknown');
    expect(c.reason).toBe('최종학년/학과 정보가 없어 소득 기준을 정할 수 없음');
    expect(c.criteria).toBeUndefined();
  });
  it('기준값이 같으면 모르더라도 client_side', () => {
    const p = profile();
    delete p.is_final_year;
    expect(one({ ...income, overrides: { final_year: { max: 8 } } }, p).state).toBe('client_side');
  });
  it('주전공 코드가 목록에 없으면 five_year 여부를 몰라 unknown', () => {
    expect(one(income, profile({ departments: ['zzz'] })).state).toBe('unknown');
  });
  it('special_status 도 overrides 로 기준이 갈리면 unknown', () => {
    const c: ConditionBase = {
      type: 'special_status',
      any_of: ['disabled'],
      overrides: { final_year: { any_of: ['disabled', 'veteran_family'] } },
    };
    expect(one(c, profile({ is_final_year: true })).criteria).toEqual({ any_of: ['disabled', 'veteran_family'] });
    expect(one(c, profile({ is_final_year: false })).criteria).toEqual({ any_of: ['disabled'] });
    const p = profile();
    delete p.is_final_year;
    expect(one(c, p).state).toBe('unknown');
  });
});

describe('I5 학과 목록에 없는 주전공 코드', () => {
  const grade: ConditionBase = {
    type: 'grade_level',
    values: [3],
    basis: 'current',
    overrides: { five_year: { values: [4] } },
  };
  it('five_year 적용 여부로 결과가 갈리면 unknown', () => {
    expect(one(grade, profile({ departments: ['zzz'] })).state).toBe('unknown');
  });
  it('결과가 갈리지 않으면 그대로', () => {
    expect(one({ ...grade, overrides: { five_year: { values: [3] } } }, profile({ departments: ['zzz'] })).state).toBe('met');
  });
});

describe('any_of 멤버 행 상태', () => {
  it('묶음 안에 unknown 과 client_side 가 같이 있으면 묶음은 client_side, 멤버는 각자 상태', () => {
    const j = judge([
      {
        any_of: [
          [{ type: 'income', basis: 'kosaf_bracket', max: 8 }, { type: 'age', max: 30 }], // client_side + unknown(birth 없음)
          [{ type: 'gpa', term: 'prev', min: 4 }], // unmet
        ],
      },
    ]);
    expect(j.conditions.map((c) => [c.path, c.state])).toEqual([
      ['conditions[0]', 'client_side'],
      ['conditions[0].any_of[0][0]', 'client_side'],
      ['conditions[0].any_of[0][1]', 'unknown'],
      ['conditions[0].any_of[1][0]', 'unmet'],
    ]);
    expect(j.result).toBe('needs_client');
  });
  it('멤버 행이 met 인 묶음 + 다른 멤버 unknown → 묶음 met', () => {
    const j = judge([
      { any_of: [[{ type: 'gpa', term: 'prev', min: 3 }], [{ type: 'age', max: 30 }]] },
    ]);
    expect(j.conditions.map((c) => c.state)).toEqual(['met', 'met', 'unknown']);
  });
});

describe('C2 중복수혜 최종 결과 합성', () => {
  const receipts: Receipt[] = [{ name: '타장학금', term: { year: 2026, semester: 2 }, nature: 'tuition', amount_krw: 4_000_000 }];
  const full = [{ type: 'exclude_if_other_coverage', min_ratio: 1 }];
  const income: RecordCondition = { type: 'income', basis: 'kosaf_bracket', max: 8 };
  const withTuition = (r: Receipt[] = receipts) => profile({ receipts: r, tuition_krw: 4_000_000 });
  const rec = (rules: object[]) => ({ tracks: [{ duplicate_rules: rules }] }) as Partial<RecordInput>;

  it('conflict → ineligible (eligible·needs_client 모두)', () => {
    expect(judge([], withTuition(), rec(full)).result).toBe('ineligible');
    expect(judge([income], withTuition(), rec(full)).result).toBe('ineligible');
  });
  it('unknown → check_needed (ineligible 은 유지)', () => {
    expect(judge([], profile({ receipts }), rec(full)).result).toBe('check_needed'); // 등록금 없음 → 비율 못 구함? 금액으로는 모름
    expect(judge([{ type: 'grade_level', values: [1], basis: 'current' }], profile({ receipts }), rec([{ type: 'other' }])).result).toBe('ineligible');
  });
  it('reduced 는 결과를 바꾸지 않는다', () => {
    const j = judge([], withTuition([{ ...receipts[0], amount_krw: 3_000_000 }]), {
      tracks: [{ amount: { kind: 'fixed_krw', value: 2_000_000 }, duplicate_rules: [{ type: 'tuition_cap_difference' }] }],
    });
    expect(j.result).toBe('eligible');
    expect(j.duplicate.result).toBe('reduced');
    expect(j.duplicate.expectedAmountKrw).toBe(1_000_000);
  });
  it('수혜 이력이 없으면 ok', () => {
    const j = judge([], profile({ receipts: [] }), rec(full));
    expect(j.result).toBe('eligible');
    expect(j.duplicate).toEqual({ result: 'ok', reasons: [], affectsExisting: [] });
  });
  it('byTrack: 유형별 결과, 대표는 더 좋은 쪽', () => {
    const j = judge([], withTuition(), {
      track_selection: 'one_of',
      tracks: [
        { name: '등록금', duplicate_rules: [{ type: 'allowed' }, ...full] },
        { name: '생활비', nature: 'living', duplicate_rules: [{ type: 'allowed' }] },
      ],
    } as Partial<RecordInput>);
    expect(j.byTrack?.map((t) => [t.track, t.result, t.duplicate.result])).toEqual([
      [0, 'ineligible', 'conflict'],
      [1, 'eligible', 'ok'],
    ]);
    expect(j.byTrack?.[0].reason).toBeDefined();
    expect(j.byTrack?.[1].reason).toBeUndefined();
    expect(j.result).toBe('eligible');
    expect(j.duplicate.result).toBe('ok');
  });
  it('byTrack 모두 conflict 면 대표도 ineligible', () => {
    const j = judge([], withTuition(), { track_selection: 'one_of', tracks: [{ duplicate_rules: full }, { duplicate_rules: full }] } as Partial<RecordInput>);
    expect(j.result).toBe('ineligible');
    expect(j.duplicate.result).toBe('conflict');
  });
});

describe('마감 시각 시간대', () => {
  const end = (e: string) => earliestDeadline([{ end: e, is_deadline: true }])?.toISOString();
  it('오프셋 없는 date-time 은 +09:00 으로 해석', () => {
    expect(end('2026-11-06T16:00:00')).toBe('2026-11-06T07:00:00.000Z');
    expect(end('2026-11-06T16:00')).toBe('2026-11-06T07:00:00.000Z');
  });
  it('오프셋·Z 가 있으면 그대로, 날짜만 있으면 그날 끝(KST)', () => {
    expect(end('2026-11-06T16:00:00+09:00')).toBe('2026-11-06T07:00:00.000Z');
    expect(end('2026-11-06T16:00:00Z')).toBe('2026-11-06T16:00:00.000Z');
    expect(end('2026-11-06')).toBe('2026-11-06T14:59:59.000Z');
  });
  it('오프셋 없는 마감이 서버 TZ 와 무관하게 판정된다', () => {
    const rec = { schedule: [{ end: '2026-10-20T10:00:00', is_deadline: true }] };
    const at = (iso: string) =>
      judgeRecord({ conditions: [], ...rec }, profile(), { now: new Date(iso), departments }).deadlinePassed;
    expect(at('2026-10-20T00:59:00Z')).toBe(false); // KST 09:59
    expect(at('2026-10-20T01:01:00Z')).toBe(true); // KST 10:01
  });
});

describe('모든 조건의 criteria (JDG-2)', () => {
  it('레코드 조건의 기준값을 내린다 (type·evidence·overrides 제외)', () => {
    const j = judge([
      { type: 'gpa', term: 'prev', min: 3.5, scale: 4.5, evidence: { quote: '직전학기 평점 3.5' } },
      { type: 'grade_level', values: [3], basis: 'current' },
    ]);
    expect(j.conditions[0].criteria).toEqual({ term: 'prev', min: 3.5, scale: 4.5 });
    expect(j.conditions[1].criteria).toEqual({ values: [3], basis: 'current' });
  });
  it('any_of 멤버 행에도 criteria 가 있다', () => {
    const j = judge([{ any_of: [[{ type: 'gpa', term: 'prev', min: 3 }], [{ type: 'age', max: 30 }]] }]);
    expect(j.conditions.map((c) => c.criteria)).toEqual([undefined, { term: 'prev', min: 3 }, { max: 30 }]);
  });
  it('final_year override 가 적용된 실효 기준값을 내린다', () => {
    const c: ConditionBase = { type: 'gpa', term: 'prev', min: 3.5, overrides: { final_year: { min: 3.0 } } };
    expect(one(c, profile({ is_final_year: true })).criteria).toEqual({ term: 'prev', min: 3.0 });
    expect(one(c, profile({ is_final_year: false })).criteria).toEqual({ term: 'prev', min: 3.5 });
  });
  it('최종학년 여부를 몰라 기준이 갈리면 기준값을 내리지 않는다', () => {
    const c: ConditionBase = { type: 'gpa', term: 'prev', min: 3.5, overrides: { final_year: { min: 3.0 } } };
    const p = profile();
    delete p.is_final_year;
    expect(one(c, p).criteria).toBeUndefined();
  });
});
