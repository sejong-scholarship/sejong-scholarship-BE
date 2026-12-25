import {
  andState,
  bestResult,
  indexDepartments,
  judgeRecord,
  orState,
  resultOf,
  type ConditionBase,
  type JudgmentBody,
  type ProfileInput,
  type RecordCondition,
  type RecordInput,
  type TermGrade,
} from './index.js';

const departments = indexDepartments([
  { code: 'cs', name: '컴퓨터공학과', field: 'engineering', program_years: 4 },
  { code: 'arch', name: '건축학과', field: 'engineering', program_years: 5 },
  { code: 'kor', name: '국어국문학과', field: 'humanities', program_years: 4 },
  { code: 'nofield', name: '계열미상학과', field: null, program_years: 4 },
]);
const NOW = new Date('2026-10-20T00:00:00+09:00');

const term = (year: number, semester: 1 | 2, extra: Partial<TermGrade> = {}): TermGrade => ({
  year,
  semester,
  status: 'enrolled',
  regular: true,
  ...extra,
});

const profile = (extra: Partial<ProfileInput> = {}): ProfileInput => ({
  enrollment_status: 'enrolled',
  grade_level: 3,
  is_final_year: false,
  within_regular_semesters: true,
  departments: ['cs'],
  terms: [
    term(2025, 2, { gpa: 3.0, credits: 15, graded_credits: 15, percentile: 85 }),
    term(2026, 1, { gpa: 3.2, credits: 15, graded_credits: 15, percentile: 88 }),
  ],
  ...extra,
});

function judge(conditions: RecordCondition[], p: ProfileInput = profile(), rec: Partial<RecordInput> = {}): JudgmentBody {
  return judgeRecord(
    { notice_type: 'application', target_term: { year: 2026, semester: 2 }, conditions, ...rec },
    p,
    { now: NOW, departments },
  );
}
const one = (c: ConditionBase, p?: ProfileInput, rec?: Partial<RecordInput>) => judge([c], p, rec).conditions[0];

describe('상태 합성', () => {
  it('AND: unmet > client_side > unknown > met', () => {
    expect(andState(['met', 'unknown', 'unmet'])).toBe('unmet');
    expect(andState(['unknown', 'client_side'])).toBe('client_side');
    expect(andState(['met', 'unknown'])).toBe('unknown');
    expect(andState(['met', 'met'])).toBe('met');
  });
  it('OR(any_of): met > 전부 unmet > client_side > unknown', () => {
    expect(orState(['unmet', 'met'])).toBe('met');
    expect(orState(['unmet', 'unmet'])).toBe('unmet');
    expect(orState(['unmet', 'unknown'])).toBe('unknown');
    expect(orState(['unknown', 'client_side'])).toBe('client_side');
  });
  it('공고 결과: unmet > client_side > unknown·unparsed > met', () => {
    expect(resultOf(['met', 'unmet', 'client_side'], false)).toBe('ineligible');
    expect(resultOf(['met', 'client_side'], false)).toBe('needs_client');
    expect(resultOf(['met', 'unknown'], false)).toBe('check_needed');
    expect(resultOf(['met'], true)).toBe('check_needed');
    expect(resultOf(['met'], false)).toBe('eligible');
  });
  it('유형 중 가장 좋은 등급', () => {
    expect(bestResult(['ineligible', 'check_needed'])).toBe('check_needed');
    expect(bestResult(['ineligible', 'eligible', 'check_needed'])).toBe('eligible');
  });
});

describe('학기 해석', () => {
  it('직전학기 reason 에 학기와 수치를 담는다', () => {
    const c = one({ type: 'gpa', term: 'prev', min: 3.5, scale: 4.5 });
    expect(c.state).toBe('unmet');
    expect(c.reason).toBe('직전학기(2026-1) 평점 3.2 < 기준 3.5');
  });
  it('계절학기(regular=false)는 prev 에 쓰지 않는다', () => {
    const p = profile({
      terms: [
        term(2025, 2, { gpa: 3.0, credits: 15 }),
        term(2026, 1, { gpa: 3.2, credits: 15 }),
        term(2026, 1, { gpa: 4.5, credits: 3, regular: false }), // 여름계절: semester 1 로 겹침
      ],
    });
    expect(one({ type: 'gpa', term: 'prev', min: 3.2 }, p).state).toBe('met');
    expect(one({ type: 'credits', term: 'prev', min: 15, scope: 'all' }, p).state).toBe('met');
    expect(one({ type: 'gpa', term: 'specific', year: 2026, semester: 1, min: 4 }, p).state).toBe('unmet');
  });
  it('target_term 이후·같은 학기 성적은 prev 가 아니다', () => {
    const p = profile({ terms: [term(2026, 1, { gpa: 3.0 }), term(2026, 2, { gpa: 4.0 })] });
    expect(one({ type: 'gpa', term: 'prev', min: 3.5 }, p).state).toBe('unmet');
  });
  it('휴학 학기는 건너뛴다', () => {
    const p = profile({
      terms: [
        term(2025, 1, { gpa: 4.0 }),
        { year: 2025, semester: 2, status: 'on_leave', regular: true },
        term(2026, 1, { gpa: 3.0 }),
      ],
    });
    const c = one({ type: 'gpa', term: 'prev2', min: 3.5 }, p);
    expect(c.state).toBe('met');
    expect(c.reason).toContain('2025-1');
  });
  it('성적이 없으면 unknown', () => {
    expect(one({ type: 'gpa', term: 'prev', min: 3 }, profile({ terms: [] })).state).toBe('unknown');
    expect(one({ type: 'gpa', term: 'specific', year: 2020, semester: 1, min: 3 }).state).toBe('unknown');
  });
  it('target_term 이 없으면 prev 는 판단할 수 없어 unknown', () => {
    expect(one({ type: 'gpa', term: 'prev', min: 3 }, profile(), { target_term: undefined }).state).toBe('unknown');
  });
  it('each_regular: 하나라도 미달이면 unmet, 학기 수가 모자라면 unknown', () => {
    const p = profile({ completed_semesters: 2 });
    expect(one({ type: 'credits', term: 'each_regular', min: 15, scope: 'all' }, p).state).toBe('met');
    expect(one({ type: 'credits', term: 'each_regular', min: 16, scope: 'all' }, p).state).toBe('unmet');
    const partial = profile({ completed_semesters: 4 });
    expect(one({ type: 'credits', term: 'each_regular', min: 15, scope: 'all' }, partial).state).toBe('unknown');
    expect(one({ type: 'credits', term: 'each_regular', min: 15, scope: 'all' }, profile()).state).toBe('unknown');
  });
  it('cumulative: 학기 목록이 완전하면 학점 가중 평균(계절학기 포함)', () => {
    const p = profile({
      completed_semesters: 2,
      terms: [
        term(2025, 2, { percentile: 80, credits: 18, graded_credits: 18 }),
        term(2026, 1, { percentile: 90, credits: 12, graded_credits: 12 }),
        term(2026, 1, { percentile: 100, credits: 6, graded_credits: 6, regular: false }),
      ],
    });
    // (80*18 + 90*12 + 100*6) / 36 = 86.67
    const c = one({ type: 'percentile_score', term: 'cumulative', min: 86 }, p);
    expect(c.state).toBe('met');
    expect(c.reason).toContain('86.67');
  });
  it('cumulative: 학기 목록이 불완전하면 학생 입력 누적값, 둘 다 없으면 unknown', () => {
    const base = { completed_semesters: 5 };
    const entered = profile({ ...base, cumulative: { percentile: 91 } });
    expect(one({ type: 'percentile_score', term: 'cumulative', min: 90 }, entered).state).toBe('met');
    expect(one({ type: 'percentile_score', term: 'cumulative', min: 90 }, profile(base)).state).toBe('unknown');
  });
  it('cumulative 학점: 합계가 기준 이상이면 met, 모자랄 때 학기가 불완전하면 unknown', () => {
    expect(one({ type: 'credits', term: 'cumulative', min: 30, scope: 'all' }, profile()).state).toBe('met');
    expect(one({ type: 'credits', term: 'cumulative', min: 60, scope: 'all' }, profile()).state).toBe('unknown');
    expect(
      one({ type: 'credits', term: 'cumulative', min: 60, scope: 'all' }, profile({ completed_semesters: 2 })).state,
    ).toBe('unmet');
  });
});

describe('overrides', () => {
  const cond: ConditionBase = {
    type: 'credits',
    term: 'prev',
    min: 18,
    scope: 'all',
    overrides: { final_year: { min: 10 } },
  };
  it('최종학년이면 기준을 덮어쓴다', () => {
    expect(one(cond, profile()).state).toBe('unmet');
    expect(one(cond, profile({ is_final_year: true })).state).toBe('met');
  });
  it('최종학년 여부를 모르고 결과가 갈리면 unknown', () => {
    const p = profile();
    delete p.is_final_year;
    expect(one(cond, p).state).toBe('unknown');
    // 어느 쪽이든 같은 결과면 그대로
    expect(one({ ...cond, min: 5, overrides: { final_year: { min: 3 } } }, p).state).toBe('met');
  });
  it('five_year: 주전공 수업연한 5년이면 grade_level 값을 덮어쓴다', () => {
    const c: ConditionBase = {
      type: 'grade_level',
      values: [3],
      basis: 'next_term',
      overrides: { five_year: { values: [4] } },
    };
    // 프로필 최근 학기 2026-1 → R = 2026-2. 대상 2027-1 은 1학기를 한 번 지나 +1학년
    const next = { target_term: { year: 2027, semester: 1 as const } };
    expect(one(c, profile({ grade_level: 2 }), next).state).toBe('met');
    expect(one(c, profile({ grade_level: 3 }), next).state).toBe('unmet');
    expect(one(c, profile({ grade_level: 3, departments: ['arch'] }), next).state).toBe('met');
  });
});

describe('학적·학과', () => {
  it('enrollment: 상태와 정규학기 이내 여부', () => {
    expect(one({ type: 'enrollment', statuses: ['enrolled'] }).state).toBe('met');
    expect(one({ type: 'enrollment', statuses: ['enrolled'] }, profile({ enrollment_status: 'on_leave' })).state).toBe('unmet');
    const c = { type: 'enrollment', statuses: ['enrolled'], within_regular_semesters: true };
    expect(one(c, profile({ within_regular_semesters: false })).state).toBe('unmet');
    const p = profile();
    delete p.within_regular_semesters;
    expect(one(c, p).state).toBe('unknown');
  });
  it('grade_level current / completed_semesters 범위', () => {
    expect(one({ type: 'grade_level', values: [3, 4], basis: 'current' }).state).toBe('met');
    expect(one({ type: 'grade_level', values: [4], basis: 'current' }).state).toBe('unmet');
    expect(one({ type: 'completed_semesters', min: 5 }, profile({ completed_semesters: 4 })).state).toBe('unmet');
    expect(one({ type: 'completed_semesters', min: 5 }).state).toBe('unknown');
  });
  it('department: include 코드·fields 계열, 복수전공 중 하나라도', () => {
    expect(one({ type: 'department', include: ['cs'] }).state).toBe('met');
    expect(one({ type: 'department', fields: ['natural', 'engineering'] }).state).toBe('met');
    expect(one({ type: 'department', fields: ['natural'] }).state).toBe('unmet');
    expect(one({ type: 'department', fields: ['humanities'] }, profile({ departments: ['cs', 'kor'] })).state).toBe('met');
    expect(one({ type: 'department', include: ['kor'] }, profile({ departments: ['cs', 'kor'] })).state).toBe('met');
  });
  it('department: 학과 정보를 알 수 없으면 unknown', () => {
    expect(one({ type: 'department', fields: ['natural'] }, profile({ departments: ['zzz'] })).state).toBe('unknown');
    expect(one({ type: 'department', fields: ['natural'] }, profile({ departments: ['nofield'] })).state).toBe('unknown');
  });
});

describe('거주지·나이·대학', () => {
  it('residence: 시도·시군구, 정규화(경기도=경기), 값이 없으면 unknown', () => {
    const c = { type: 'residence', regions: [{ sido: '경기', sigungu: '의왕시' }], basis: 'student' };
    expect(one(c, profile({ residence: { sido: '경기도', sigungu: '의왕시' } })).state).toBe('met');
    expect(one(c, profile({ residence: { sido: '경기도', sigungu: '수원시' } })).state).toBe('unmet');
    expect(one(c, profile({ residence: { sido: '서울' } })).state).toBe('unmet');
    expect(one(c, profile({ residence: { sido: '경기도' } })).state).toBe('unknown');
    expect(one(c, profile()).state).toBe('unknown');
  });
  it('residence: basis 별 필드, min_years 는 확인 불가라 unknown', () => {
    const c = { type: 'residence', regions: [{ sido: '서울' }], basis: 'guardian' };
    expect(one(c, profile({ guardian_residence: { sido: '서울특별시' } })).state).toBe('met');
    expect(one(c, profile({ residence: { sido: '서울' } })).state).toBe('unknown');
    expect(one({ ...c, min_years: 3 }, profile({ guardian_residence: { sido: '서울' } })).state).toBe('unknown');
  });
  it('age: 올해 기준 연 나이·만 나이가 모두 범위 안/밖이면 확정, 걸치면 unknown', () => {
    const c = { type: 'age', min: 19, max: 39 };
    expect(one(c, profile({ birth_year: 2000 })).state).toBe('met'); // 26·25세
    expect(one(c, profile({ birth_year: 1980 })).state).toBe('unmet'); // 46·45세
    expect(one({ type: 'age', max: 26 }, profile({ birth_year: 2000 })).state).toBe('met');
    expect(one({ type: 'age', max: 25 }, profile({ birth_year: 2000 })).state).toBe('unknown');
    expect(one(c, profile()).state).toBe('unknown');
  });
  it('age: 기준 날짜는 주입한 시계(Asia/Seoul)를 따른다', () => {
    const p = profile({ birth_year: 2000 });
    const at = (iso: string) =>
      judgeRecord({ conditions: [{ type: 'age', min: 27 }] }, p, { now: new Date(iso), departments }).conditions[0].state;
    expect(at('2026-12-31T14:59:00Z')).toBe('unmet'); // 서울 2026-12-31: 26·25세
    expect(at('2026-12-31T15:01:00Z')).toBe('unknown'); // 서울 2027-01-01: 27·26세라 걸친다
  });
  it('university: 세종대 고정값(4년제, 서울)과 비교', () => {
    expect(one({ type: 'university', types: ['four_year'] }).state).toBe('met');
    expect(one({ type: 'university', types: ['junior_college'] }).state).toBe('unmet');
    expect(one({ type: 'university', regions: ['서울'] }).state).toBe('met');
    expect(one({ type: 'university', regions: ['경기'] }).state).toBe('unmet');
  });
});

describe('client_side 조건', () => {
  it('income · special_status 는 항상 client_side + 기준값(criteria)', () => {
    const j = judge([
      { type: 'income', basis: 'kosaf_bracket', max: 8 },
      { type: 'special_status', any_of: ['disabled', 'veteran_family'] },
    ]);
    expect(j.conditions[0]).toMatchObject({ state: 'client_side', criteria: { basis: 'kosaf_bracket', max: 8 } });
    expect(j.conditions[1]).toMatchObject({
      state: 'client_side',
      criteria: { any_of: ['disabled', 'veteran_family'] },
    });
    expect(j.result).toBe('needs_client');
  });
  it('다른 조건에 unmet 이 있으면 client_side 가 있어도 ineligible', () => {
    const j = judge([
      { type: 'income', basis: 'kosaf_bracket', max: 8 },
      { type: 'grade_level', values: [1], basis: 'current' },
    ]);
    expect(j.result).toBe('ineligible');
  });
  it('unknown 과 client_side 가 같이 있으면 브라우저가 이어받도록 needs_client', () => {
    const j = judge(
      [{ type: 'income', basis: 'kosaf_bracket', max: 8 }, { type: 'age', max: 30 }],
      profile(),
    );
    expect(j.result).toBe('needs_client');
  });
  it('any_of 안의 client_side: 묶음은 client_side, 멤버 행에 criteria', () => {
    const j = judge([
      {
        any_of: [
          [{ type: 'income', basis: 'median_income_pct', max: 100 }],
          [{ type: 'gpa', term: 'prev', min: 4 }],
        ],
      },
    ]);
    expect(j.conditions.map((c) => [c.path, c.state])).toEqual([
      ['conditions[0]', 'client_side'],
      ['conditions[0].any_of[0][0]', 'client_side'],
      ['conditions[0].any_of[1][0]', 'unmet'],
    ]);
    expect(j.conditions[1].criteria).toEqual({ basis: 'median_income_pct', max: 100 });
    expect(j.result).toBe('needs_client');
  });
});

describe('any_of · 공고 결과', () => {
  const anyOf: RecordCondition = {
    any_of: [
      [{ type: 'percentile_score', term: 'specific', year: 2026, semester: 1, min: 87 }],
      [{ type: 'gpa', term: 'specific', year: 2026, semester: 1, min: 3.5 }],
    ],
    evidence: { quote: '백분위 87점 이상 또는 3.5점 이상' },
  };
  it('멤버 경로는 conditions[i].any_of[g][k], 묶음 근거를 보존', () => {
    const j = judge([anyOf]);
    expect(j.conditions[0]).toMatchObject({ path: 'conditions[0]', type: 'any_of', state: 'met' });
    expect(j.conditions[0].evidence?.quote).toContain('백분위');
    expect(j.conditions[1].path).toBe('conditions[0].any_of[0][0]');
    expect(j.conditions[2].path).toBe('conditions[0].any_of[1][0]');
  });
  it('그룹 안은 AND', () => {
    const j = judge([
      {
        any_of: [
          [
            { type: 'gpa', term: 'prev', min: 3 },
            { type: 'credits', term: 'prev', min: 99, scope: 'all' },
          ],
        ],
      },
    ]);
    expect(j.conditions[0].state).toBe('unmet');
  });
  it('unparsed 가 있으면 check_needed, self_checks 는 판정에 영향 없음', () => {
    const base: Partial<RecordInput> = { self_checks: [{ text: '통장', evidence: { quote: '통장' } }] };
    expect(judge([], profile(), base).result).toBe('eligible');
    expect(judge([], profile(), base).selfChecks).toEqual([{ text: '통장', evidence: { quote: '통장' } }]);
    const withUnparsed = judge([], profile(), { unparsed: [{ text: '어학 점수', evidence: { quote: 'TOEIC' } }] });
    expect(withUnparsed.result).toBe('check_needed');
    expect(withUnparsed.unparsed).toHaveLength(1);
  });
  it('unmet 이 있으면 unparsed 가 있어도 ineligible', () => {
    const j = judge([{ type: 'grade_level', values: [1], basis: 'current' }], profile(), {
      unparsed: [{ text: 'x' }],
    });
    expect(j.result).toBe('ineligible');
  });
  it('application 이 아닌 공고와 알 수 없는 조건 타입은 check_needed', () => {
    expect(judge([], profile(), { notice_type: 'result' }).result).toBe('check_needed');
    expect(judge([{ type: 'weird' }]).result).toBe('check_needed');
  });
  it('track_selection one_of: byTrack 과 대표 결과', () => {
    const j = judge([], profile(), {
      track_selection: 'one_of',
      tracks: [{ name: '가' }, { name: '나' }],
    });
    const ok = { result: 'ok', reasons: [], affectsExisting: [] };
    expect(j.byTrack).toEqual([
      { track: 0, name: '가', result: 'eligible', duplicate: ok },
      { track: 1, name: '나', result: 'eligible', duplicate: ok },
    ]);
    expect(judge([], profile(), { track_selection: 'single', tracks: [{}] }).byTrack).toBeUndefined();
  });
  it('deadlinePassed: is_deadline 마감이 지났는지', () => {
    const open = judge([], profile(), { schedule: [{ step: '접수', end: '2026-11-06T16:00:00+09:00', is_deadline: true }] });
    const closed = judge([], profile(), { schedule: [{ step: '접수', end: '2026-10-19', is_deadline: true }] });
    const none = judge([]);
    expect([open.deadlinePassed, closed.deadlinePassed, none.deadlinePassed]).toEqual([false, true, false]);
  });
});
