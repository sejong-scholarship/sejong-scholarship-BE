import { judgeDuplicate, matchName, normalizeName, type PublishedRecord } from './duplicate.js';
import type {
  DuplicateEffect,
  DuplicateRule,
  Nature,
  Receipt,
  RecordInput,
  RecordTrack,
} from './types.js';

// 중복수혜 판정 표 기반 테스트. 기대값은 eligibility-schema-v1.md §7 "판정 세부"에서 손으로 정했다.
const TERM = { year: 2026, semester: 2 } as const;
const OTHER_TERM = { year: 2026, semester: 1 } as const;
const M = 1_000_000;
const T = 4 * M;

const rc = (
  amount: number | undefined,
  extra: Partial<Receipt> = {},
  nature: Nature = 'tuition',
): Receipt => ({
  name: '교외 장학금',
  term: TERM,
  nature,
  ...(amount !== undefined ? { amount_krw: amount } : {}),
  ...extra,
});
const track = (rules: DuplicateRule[], extra: Partial<RecordTrack> = {}): RecordTrack => ({
  amount: { kind: 'fixed_krw', value: M },
  nature: 'tuition',
  duplicate_rules: rules,
  ...extra,
});
const cov = (min_ratio: number): DuplicateRule => ({ type: 'exclude_if_other_coverage', min_ratio });
const cap: DuplicateRule = { type: 'tuition_cap_difference' };
const nodouble: DuplicateRule = { type: 'no_double_support' };
const received = (...names: string[]): DuplicateRule => ({ type: 'exclude_if_received', names });
const living = (max_krw: number): DuplicateRule => ({ type: 'living_cap', max_krw });
const noLookup = () => undefined;

interface Row {
  name: string;
  track?: RecordTrack;
  receipts: Receipt[];
  tuition?: number | undefined;
  term?: null;
  result: DuplicateEffect;
  expected?: number | null;
  original?: number | null;
}
const T0: number | undefined = T;

const rows: Row[] = [
  // --- 수혜 없음 · allowed · 규칙 없음 ---
  { name: '수혜 없음 → ok', track: track([cov(1), cap]), receipts: [], tuition: T0, result: 'ok' },
  { name: 'allowed + 같은 학기 수혜 → ok', track: track([{ type: 'allowed' }]), receipts: [rc(2 * M)], tuition: T0, result: 'ok' },
  { name: '규칙 없음 + 같은 학기 수혜 → unknown (공고가 언급하지 않음)', track: track([]), receipts: [rc(M)], tuition: T0, result: 'unknown' },
  { name: '규칙 없음 + 다른 학기 수혜만 → ok', track: track([]), receipts: [rc(M, { term: OTHER_TERM })], tuition: T0, result: 'ok' },
  { name: '트랙 자체가 없음 + 같은 학기 수혜 → unknown', track: undefined, receipts: [rc(M)], tuition: T0, result: 'unknown' },
  { name: '다른 학기 수혜는 합산하지 않음 (J11)', track: track([cov(1), cap, nodouble]), receipts: [rc(T, { term: OTHER_TERM })], tuition: T0, result: 'ok' },

  // --- exclude_if_other_coverage ---
  { name: 'coverage: 비율이 정확히 min_ratio(0.8) → conflict', track: track([cov(0.8)]), receipts: [rc(3_200_000)], tuition: T0, result: 'conflict' },
  { name: 'coverage: min_ratio 바로 아래 → ok', track: track([cov(0.8)]), receipts: [rc(3_199_999)], tuition: T0, result: 'ok' },
  { name: 'coverage: 등록금과 같은 합(1.0) → conflict (J09)', track: track([cov(1)]), receipts: [rc(T)], tuition: T0, result: 'conflict' },
  { name: 'coverage: 여러 수혜의 합이 등록금 초과 → conflict (J12)', track: track([cov(1)]), receipts: [rc(2_500_000), rc(2 * M)], tuition: T0, result: 'conflict' },
  { name: 'coverage: coverage_ratio 만 있고 등록금 없음, 비율 ≥ min → conflict', track: track([cov(0.8)]), receipts: [rc(undefined, { coverage_ratio: 0.8 })], tuition: undefined, result: 'conflict' },
  { name: 'coverage: coverage_ratio 만 있고 min 미만 → ok', track: track([cov(0.8)]), receipts: [rc(undefined, { coverage_ratio: 0.5 })], tuition: undefined, result: 'ok' },
  { name: 'coverage: 수혜 금액·비율 모두 없음 → unknown (J10)', track: track([cov(1)]), receipts: [rc(undefined)], tuition: T0, result: 'unknown' },
  { name: 'coverage: 금액은 있지만 등록금 없음 → unknown', track: track([cov(1)]), receipts: [rc(M)], tuition: undefined, result: 'unknown' },
  { name: 'coverage: 등록금 0원은 미입력과 같다 → unknown', track: track([cov(1)]), receipts: [rc(M)], tuition: 0, result: 'unknown' },
  { name: 'coverage: 금액 모르는 수혜가 있어도 아는 합이 이미 기준 이상 → conflict', track: track([cov(0.8)]), receipts: [rc(3_500_000), rc(undefined)], tuition: T0, result: 'conflict' },
  { name: 'coverage: 생활비성 수혜는 합산하지 않음', track: track([cov(0.5)]), receipts: [rc(3 * M, {}, 'living')], tuition: T0, result: 'ok' },
  { name: 'coverage: 금액 0원 수혜 → ok', track: track([cov(1)]), receipts: [rc(0)], tuition: T0, result: 'ok' },

  // --- tuition_cap_difference ---
  { name: 'cap: 3.5M 수혜 → 1M 이 0.5M 으로 (J08)', track: track([cap]), receipts: [rc(3_500_000)], tuition: T0, result: 'reduced', expected: 500_000, original: M },
  { name: 'cap: 0원 차액(수혜 = 등록금) → conflict', track: track([cap]), receipts: [rc(T)], tuition: T0, result: 'conflict' },
  { name: 'cap: 수혜가 등록금 초과 → conflict', track: track([cap]), receipts: [rc(5 * M)], tuition: T0, result: 'conflict' },
  { name: 'cap: 남은 등록금이 장학금액과 정확히 같음 → ok', track: track([cap]), receipts: [rc(3 * M)], tuition: T0, result: 'ok' },
  { name: 'cap: 남은 등록금이 충분 → ok', track: track([cap]), receipts: [rc(M)], tuition: T0, result: 'ok' },
  { name: 'cap: 등록금 미입력 → reduced + 예상 금액 null', track: track([cap]), receipts: [rc(M)], tuition: undefined, result: 'reduced', expected: null, original: M },
  { name: 'cap: 등록금 미입력이어도 등록금성 수혜가 없으면 ok', track: track([cap]), receipts: [rc(M, {}, 'living')], tuition: undefined, result: 'ok' },
  { name: 'cap: 수혜 금액 없음 → unknown', track: track([cap]), receipts: [rc(undefined)], tuition: T0, result: 'unknown' },
  { name: 'cap: tuition_full 장학금 → 등록금 − 수혜', track: track([cap], { amount: { kind: 'tuition_full' } }), receipts: [rc(M)], tuition: T0, result: 'reduced', expected: 3 * M, original: T },
  { name: 'cap: tuition_full 인데 등록금 미입력 → reduced + null, 원래 금액도 null', track: track([cap], { amount: { kind: 'tuition_full' } }), receipts: [rc(M)], tuition: undefined, result: 'reduced', expected: null, original: null },
  { name: 'cap: tuition_ratio 0.5 장학금 → min(2M, 1M)', track: track([cap], { amount: { kind: 'tuition_ratio', value: 0.5 } }), receipts: [rc(3 * M)], tuition: T0, result: 'reduced', expected: M, original: 2 * M },
  { name: 'cap: variable 금액 + 남은 등록금 있음 → unknown', track: track([cap], { amount: { kind: 'variable' } }), receipts: [rc(M)], tuition: T0, result: 'unknown' },
  { name: 'cap: variable 금액이어도 남은 등록금 0 → conflict', track: track([cap], { amount: { kind: 'variable' } }), receipts: [rc(T)], tuition: T0, result: 'conflict' },

  // --- no_double_support ---
  { name: 'double: 수혜 합이 등록금과 같음 → conflict', track: track([nodouble]), receipts: [rc(T)], tuition: T0, result: 'conflict' },
  { name: 'double: 수혜 + 이 장학금 > 등록금 (cap 없음) → conflict', track: track([nodouble]), receipts: [rc(3_500_000)], tuition: T0, result: 'conflict' },
  { name: 'double: 수혜 + 이 장학금 = 등록금 → ok', track: track([nodouble]), receipts: [rc(3 * M)], tuition: T0, result: 'ok' },
  { name: 'double: cap 이 같은 트랙에 있으면 합이 등록금 미만일 때 ok', track: track([cap, nodouble]), receipts: [rc(3_500_000)], tuition: T0, result: 'reduced', expected: 500_000, original: M },
  { name: 'double: 등록금 미입력 → unknown', track: track([nodouble]), receipts: [rc(M)], tuition: undefined, result: 'unknown' },
  { name: 'double: 수혜 금액 모름 → unknown', track: track([nodouble]), receipts: [rc(undefined)], tuition: T0, result: 'unknown' },
  { name: 'double: 이 장학금 금액 모름(variable) + 수혜 합 < 등록금 → unknown', track: track([nodouble], { amount: { kind: 'variable' } }), receipts: [rc(M)], tuition: T0, result: 'unknown' },
  { name: 'double: 등록금성 수혜가 없으면 ok (생활비성만)', track: track([nodouble]), receipts: [rc(T, {}, 'living')], tuition: T0, result: 'ok' },

  // --- exclude_if_received ---
  { name: 'received: 이름 완전 일치(공백·"장학금" 접미어·괄호 정규화) → conflict', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수장학금 (이공계)', term: { year: 2025, semester: 1 } })], tuition: T0, result: 'conflict' },
  { name: 'received: 과거 학기 수혜도 검사 (J16)', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수장학금(이공계)', term: { year: 2025, semester: 1 } })], tuition: T0, result: 'conflict' },
  { name: 'received: 부분 일치(포함 관계)는 unknown', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수장학금', term: { year: 2025, semester: 1 } })], tuition: T0, result: 'unknown' },
  { name: 'received: 괄호 안 내용이 다르면(인문) 같은 장학금이 아님 → ok', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수장학금(인문)', term: { year: 2025, semester: 1 } })], tuition: T0, result: 'ok' },
  { name: 'received: 이력에 없음 → ok', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(M, { name: '교외 장학금' })], tuition: T0, result: 'ok' },
  { name: 'received: 서비스 공고 수혜는 공고명으로도 비교', track: track([received('성적향상 장학금')]), receipts: [rc(M, { name: '내 성적장학', scholarship_id: 'merit' })], tuition: T0, result: 'conflict' },

  { name: 'received: 공고명에 학기 접두어가 붙어 있으면 부분 일치 → unknown', track: track([received('성적향상 장학금')]), receipts: [rc(M, { name: '내 성적장학', scholarship_id: 'merit2' })], tuition: T0, result: 'unknown' },

  // --- living_cap ---
  { name: 'living: 생활비성 합이 상한과 같음 → conflict', track: track([living(3 * M)]), receipts: [rc(3 * M, {}, 'living')], tuition: T0, result: 'conflict' },
  { name: 'living: 상한 미만 → ok', track: track([living(3 * M)]), receipts: [rc(2_999_999, {}, 'living')], tuition: T0, result: 'ok' },
  { name: 'living: 금액 모름 → unknown', track: track([living(3 * M)]), receipts: [rc(undefined, {}, 'living')], tuition: T0, result: 'unknown' },
  { name: 'living: 등록금성 수혜는 합산하지 않음 → ok', track: track([living(M)]), receipts: [rc(5 * M)], tuition: T0, result: 'ok' },

  // --- other · 성격 mixed/unknown ---
  { name: 'other: 같은 학기 수혜가 있으면 unknown', track: track([{ type: 'other', text: '심사 후 결정' }]), receipts: [rc(M)], tuition: T0, result: 'unknown' },
  { name: 'other: 같은 학기 수혜가 없어도 수혜 이력이 있으면 unknown (I1)', track: track([{ type: 'other' }]), receipts: [rc(M, { term: OTHER_TERM })], tuition: T0, result: 'unknown' },
  { name: '모르는 규칙 타입 + 다른 학기 수혜 → unknown (I1)', track: track([{ type: 'weird' } as unknown as DuplicateRule]), receipts: [rc(M, { term: OTHER_TERM })], tuition: T0, result: 'unknown' },
  { name: '합산 규칙 4종은 같은 학기 수혜가 없으면 여전히 ok', track: track([cov(1), cap, nodouble, living(M)]), receipts: [rc(M, { term: OTHER_TERM })], tuition: T0, result: 'ok' },

  // --- 6. coverage_ratio 만 있을 때 no_double_support ---
  { name: 'double: coverage_ratio 합 1.0, 등록금 없음 → conflict', track: track([nodouble]), receipts: [rc(undefined, { coverage_ratio: 1 })], tuition: undefined, result: 'conflict' },
  { name: 'double: coverage_ratio 0.6 + 0.4, 등록금 없음 → conflict', track: track([nodouble]), receipts: [rc(undefined, { coverage_ratio: 0.6 }), rc(undefined, { coverage_ratio: 0.4 })], tuition: undefined, result: 'conflict' },
  { name: 'double: coverage_ratio 0.5, 등록금 없음 → unknown', track: track([nodouble]), receipts: [rc(undefined, { coverage_ratio: 0.5 })], tuition: undefined, result: 'unknown' },

  // --- 5. 대상 학기 없음: 학기와 무관한 규칙은 평가 ---
  { name: '학기 없음: exclude_if_received exact → conflict', track: track([received('국가우수장학금')]), receipts: [rc(M, { name: '국가우수장학금' })], tuition: T0, term: null, result: 'conflict' },
  { name: '학기 없음: exclude_if_received 일치 없음 → ok', track: track([received('국가우수장학금')]), receipts: [rc(M, { name: '교내 장학' })], tuition: T0, term: null, result: 'ok' },
  { name: '학기 없음: allowed 만 → ok', track: track([{ type: 'allowed' }]), receipts: [rc(M)], tuition: T0, term: null, result: 'ok' },
  { name: '학기 없음: 합산 규칙은 unknown', track: track([cap]), receipts: [rc(M)], tuition: T0, term: null, result: 'unknown' },
  { name: '학기 없음: 규칙 없음 → unknown', track: track([]), receipts: [rc(M)], tuition: T0, term: null, result: 'unknown' },
  { name: '학기 없음: allowed + 합산 규칙 → unknown', track: track([{ type: 'allowed' }, cov(1)]), receipts: [rc(M)], tuition: T0, term: null, result: 'unknown' },

  // --- C1 이름 정규화 ---
  { name: 'C1: 괄호 위치가 달라도 exact → conflict', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수(이공계)장학금', term: OTHER_TERM })], tuition: T0, result: 'conflict' },
  { name: 'C1: 어순이 달라도 exact → conflict', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '이공계 국가우수장학금', term: OTHER_TERM })], tuition: T0, result: 'conflict' },
  { name: 'C1: "장학금" 대신 "장학" → conflict', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수장학(이공계)', term: OTHER_TERM })], tuition: T0, result: 'conflict' },
  { name: 'C1: 잡음 단어(연도·신규·선발)만 다르면 partial → unknown', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '2026 국가우수장학금 이공계 신규 선발', term: OTHER_TERM })], tuition: T0, result: 'unknown' },
  { name: 'C1: 인문은 이공계와 conflict 아님', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가우수장학금(인문)', term: OTHER_TERM })], tuition: T0, result: 'ok' },
  { name: 'C1: 국가장학금은 국가우수(이공계)와 무관 → ok (잡음 줄임)', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(undefined, { name: '국가장학금', term: OTHER_TERM })], tuition: T0, result: 'ok' },
  { name: 'C1: "장학" 접미어 차이는 exact → conflict', track: track([received('세종대왕나눔장학금')]), receipts: [rc(undefined, { name: '세종대왕나눔 장학', term: OTHER_TERM })], tuition: T0, result: 'conflict' },
  { name: 'C1: 이름 일부가 더 붙으면 Jaccard·포함 partial → unknown', track: track([received('세종대왕나눔장학금')]), receipts: [rc(undefined, { name: '세종대왕나눔사랑장학금', term: OTHER_TERM })], tuition: T0, result: 'unknown' },

  // --- I3 정방향: 게시 레코드 name 도 비교 ---
  { name: 'I3: 서비스 공고 레코드의 name 으로도 비교 → conflict', track: track([received('국가우수장학금(이공계)')]), receipts: [rc(M, { name: '내 장학', scholarship_id: 'named' })], tuition: T0, result: 'conflict' },
  { name: 'nature mixed + 결과가 달라질 수 있음 → unknown', track: track([cov(1)]), receipts: [rc(T, {}, 'mixed')], tuition: T0, result: 'unknown' },
  { name: 'nature unknown + 결과가 달라질 수 있음(cap) → unknown', track: track([cap]), receipts: [rc(3_500_000, {}, 'unknown')], tuition: T0, result: 'unknown' },
  { name: 'nature mixed 라도 결과가 같으면 확정 (소액은 어느 쪽이든 ok)', track: track([cov(1)]), receipts: [rc(100_000, {}, 'mixed')], tuition: T0, result: 'ok' },
  { name: 'nature unknown 이어도 이미 충돌이면 conflict', track: track([cov(1)]), receipts: [rc(T), rc(M, {}, 'unknown')], tuition: T0, result: 'conflict' },
  { name: 'nature mixed + 금액 모름 + 확정 근거 없음 → unknown', track: track([cov(1)]), receipts: [rc(undefined, {}, 'mixed')], tuition: T0, result: 'unknown' },

  // --- 여러 규칙 우선순위 ---
  { name: '우선순위: reduced + ok → reduced', track: track([cap, cov(1)]), receipts: [rc(3_500_000)], tuition: T0, result: 'reduced', expected: 500_000, original: M },
  { name: '우선순위: reduced + unknown → unknown', track: track([cap, { type: 'other' }]), receipts: [rc(3_500_000)], tuition: T0, result: 'unknown' },
  { name: '우선순위: unknown + conflict → conflict', track: track([{ type: 'other' }, cov(1)]), receipts: [rc(T)], tuition: T0, result: 'conflict' },
  { name: '우선순위: allowed + conflict → conflict (allowed 는 다른 규칙을 막지 않음)', track: track([{ type: 'allowed' }, cov(1)]), receipts: [rc(T)], tuition: T0, result: 'conflict' },
  { name: '우선순위: 3개 모두 걸리면 conflict', track: track([cap, cov(1), nodouble]), receipts: [rc(T)], tuition: T0, result: 'conflict' },
];

describe('중복수혜 판정 (지원하려는 공고 쪽)', () => {
  it.each(rows)('$name', (r) => {
    const d = judgeDuplicate({
      track: r.track,
      targetTerm: r.term === null ? undefined : TERM,
      receipts: r.receipts,
      tuitionKrw: r.tuition,
      lookup: (id) => ({ merit: { record: {}, title: '성적향상장학금' }, merit2: { record: {}, title: '2026-2 성적향상장학금' }, named: { record: { name: '국가우수(이공계)장학금' }, title: '2026-2 신규 장학 안내' } } as Record<string, PublishedRecord>)[id],
    });
    expect(d.result).toBe(r.result);
    if (r.result === 'reduced') {
      expect(d.expectedAmountKrw).toBe(r.expected);
      expect(d.originalAmountKrw).toBe(r.original);
    } else {
      expect(d.expectedAmountKrw).toBeUndefined();
    }
    if (!r.receipts.some((x) => x.scholarship_id)) expect(d.affectsExisting).toEqual([]);
    // 근거: 수혜가 있으면 reasons 가 비지 않고, 가장 나쁜 reason 이 result 와 같다
    if (r.receipts.length > 0 && (r.track?.duplicate_rules?.length ?? 0) > 0) expect(d.reasons.length).toBeGreaterThan(0);
  });

  it('reasons 에 규칙 근거(evidence)가 그대로 담긴다', () => {
    const d = judgeDuplicate({
      track: track([{ ...cov(1), evidence: { quote: '타장학금을 전액 수혜한 자' } }]),
      targetTerm: TERM,
      receipts: [rc(T)],
      tuitionKrw: T,
      lookup: noLookup,
    });
    expect(d.reasons[0]).toMatchObject({ rule: 'exclude_if_other_coverage', effect: 'conflict', evidence: { quote: '타장학금을 전액 수혜한 자' } });
  });

  it('대상 학기를 모르면 수혜가 있을 때 unknown', () => {
    const d = judgeDuplicate({ track: track([cov(1)]), targetTerm: undefined, receipts: [rc(M)], tuitionKrw: T, lookup: noLookup });
    expect(d.result).toBe('unknown');
  });
});

describe('이름 정규화', () => {
  it.each([
    ['성적향상 장학금', '성적향상'],
    ['성적향상장학금', '성적향상'],
    ['국가우수장학금(이공계)', '국가우수이공계'],
    ['국가우수(이공계)장학금', '국가우수이공계'],
    ['국가우수장학(이공계)', '국가우수이공계'],
    ['성적·향상-장학금', '성적향상'],
    [' 교외 (A) 장학금 ', '교외a'],
    ['장학금', '장학금'], // 접미어만 있는 이름은 그대로
  ])('%s → %s', (input, out) => {
    expect(normalizeName(input)).toBe(out);
  });
});

// --- 양방향: 이미 받는 장학금 쪽 ---
const published = (tracks: RecordTrack[], title?: string): PublishedRecord => ({
  record: { target_term: TERM, tracks } as RecordInput,
  ...(title ? { title } : {}),
});
const existing = (amount: number | undefined, extra: Partial<Receipt> = {}): Receipt =>
  rc(amount, { name: '2026-2 성적향상장학금', scholarship_id: 'merit', ...extra });

function bidir(
  newTrack: RecordTrack,
  receipts: Receipt[],
  lookup: Record<string, PublishedRecord | undefined>,
  tuition: number | undefined = T,
) {
  return judgeDuplicate({
    track: newTrack,
    targetTerm: TERM,
    receipts,
    tuitionKrw: tuition,
    targetName: '이공계 임시장학금',
    lookup: (id) => lookup[id],
  });
}
const full = track([{ type: 'allowed' }], { amount: { kind: 'tuition_full' } });
const meritRules = track([cap, cov(1), nodouble]);

describe('양방향 (affectsExisting)', () => {
  it('상대 공고 규칙이 걸리면 canceled, 이쪽 결과는 ok (J19)', () => {
    const d = bidir(full, [existing(M)], { merit: published([meritRules]) });
    expect(d.result).toBe('ok');
    expect(d.affectsExisting).toHaveLength(1);
    expect(d.affectsExisting[0]).toMatchObject({ receiptName: '2026-2 성적향상장학금', scholarshipId: 'merit', effect: 'canceled' });
  });

  it('상대가 차액 지급이면 reduced + 줄어든 예상 금액', () => {
    // 상대 공고 3M(받는 중), 새 장학금 2M(등록금성) → 상대는 min(3M, 4M-2M)=2M
    const d = bidir(track([{ type: 'allowed' }], { amount: { kind: 'fixed_krw', value: 2 * M } }), [existing(3 * M)], { merit: published([track([cap])]) });
    expect(d.affectsExisting[0]).toMatchObject({ effect: 'reduced', expectedAmountKrw: 2 * M });
  });

  it('새 장학금이 상대의 차액 범위 안이면 영향 없음', () => {
    const d = bidir(track([{ type: 'allowed' }], { amount: { kind: 'fixed_krw', value: M } }), [existing(M)], { merit: published([track([cap])]) });
    expect(d.affectsExisting).toEqual([]);
  });

  it('상대 공고 트랙이 여럿이고 결과가 다르면 unknown', () => {
    const d = bidir(full, [existing(M)], {
      merit: published([track([cap, cov(1)]), track([{ type: 'allowed' }])]),
    });
    expect(d.affectsExisting).toHaveLength(1);
    expect(d.affectsExisting[0].effect).toBe('unknown');
  });

  it('상대 공고 트랙이 여럿이어도 모두 같은 결과면 그 결과', () => {
    const d = bidir(full, [existing(M)], { merit: published([meritRules, track([cov(1)])]) });
    expect(d.affectsExisting[0].effect).toBe('canceled');
  });

  it('상대 공고에 중복 규칙이 없으면 unknown', () => {
    const d = bidir(full, [existing(M)], { merit: published([track([])]) });
    expect(d.affectsExisting[0].effect).toBe('unknown');
  });

  it('게시되지 않은(조회되지 않는) 공고는 무시', () => {
    const d = bidir(full, [existing(M)], {});
    expect(d.affectsExisting).toEqual([]);
    expect(d.result).toBe('ok');
  });

  it('학기가 다르면 서로 영향 없음', () => {
    const d = bidir(full, [existing(M, { term: OTHER_TERM })], { merit: published([meritRules]) });
    expect(d.affectsExisting).toEqual([]);
  });

  it('scholarship_id 가 없는 직접 입력은 양방향 대상이 아니다', () => {
    const d = bidir(full, [rc(M)], { merit: published([meritRules]) });
    expect(d.affectsExisting).toEqual([]);
  });

  it('새 장학금 금액이 variable 이면 상대 영향은 unknown', () => {
    const d = bidir(track([{ type: 'allowed' }], { amount: { kind: 'variable' } }), [existing(M)], { merit: published([track([cap])]) });
    expect(d.affectsExisting[0].effect).toBe('unknown');
  });

  it('새 장학금이 생활비성이면 상대의 등록금 규칙은 영향 없음', () => {
    const d = bidir(track([{ type: 'allowed' }], { nature: 'living', amount: { kind: 'fixed_krw', value: 3_500_000 } }), [existing(M)], { merit: published([meritRules]) });
    expect(d.affectsExisting).toEqual([]);
  });

  it('상대의 exclude_if_received 가 이 공고 이름과 일치하면 canceled', () => {
    const d = bidir(full, [existing(M)], { merit: published([track([received('이공계 임시장학금')])]) });
    expect(d.affectsExisting[0].effect).toBe('canceled');
  });

  it('이쪽이 conflict 여도 affectsExisting 은 함께 계산된다 (이쪽 conflict 우선)', () => {
    const d = bidir(track([cov(0.2)], { amount: { kind: 'tuition_full' } }), [existing(M)], { merit: published([meritRules]) });
    expect(d.result).toBe('conflict');
    expect(d.affectsExisting).toHaveLength(1);
  });

  it('근거(evidence)와 문장이 담긴다', () => {
    const rules = track([{ ...cov(1), evidence: { quote: '타장학금을 전액 수혜한 자' } }]);
    const d = bidir(full, [existing(M)], { merit: published([rules]) });
    expect(d.affectsExisting[0].evidence).toEqual({ quote: '타장학금을 전액 수혜한 자' });
    expect(d.affectsExisting[0].text).toContain('성적향상장학금');
  });
});

describe('이름 비교 보강 (C1)', () => {
  it('핵심 토큰 집합이 같으면 partial, 인문·국가장학금처럼 다른 이름은 none', () => {
    expect(matchName('국가우수장학금(이공계)', '이공계 국가우수 신규')).toBe('partial');
    expect(matchName('국가우수장학금(이공계)', '국가우수장학금(인문)')).toBe('none');
    expect(matchName('국가장학금', '국가우수장학금(이공계)')).toBe('none');
    expect(matchName('국가장학금', '국가근로장학금')).toBe('none');
    expect(matchName('국가우수장학금(이공계)', '이공계 국가우수장학금')).toBe('exact');
  });
});

// --- I2 대상 공고 자신 ---
describe('수혜가 대상 공고 자신 (I2)', () => {
  const self = (amount: number) => rc(amount, { name: '이공계 임시장학금', scholarship_id: 'me' });
  const run = (receipts: Receipt[], t: RecordTrack) =>
    judgeDuplicate({ track: t, targetTerm: TERM, receipts, tuitionKrw: T, targetId: 'me', targetName: '이공계 임시장학금', lookup: () => ({ record: { target_term: TERM, tracks: [meritRules] } as RecordInput, title: '이공계 임시장학금' }) });
  it('자기 자신만 수혜 → 합산에서 빠지고 ok + 안내', () => {
    const d = run([self(T)], track([cov(0.5), nodouble]));
    expect(d.result).toBe('ok');
    expect(d.affectsExisting).toEqual([]);
    expect(d.reasons.some((r) => r.effect === 'ok' && r.text.includes('이미 받고 있는 장학금입니다'))).toBe(true);
  });
  it('자기 자신 + 다른 수혜 → 다른 수혜만 합산', () => {
    const d = run([self(T), rc(M)], track([cov(0.5)]));
    expect(d.result).toBe('ok');
    expect(d.affectsExisting).toEqual([]);
  });
  it('자기 자신 + 충분히 큰 다른 수혜 → 여전히 conflict', () => {
    const d = run([self(M), rc(T)], track([cov(0.5)]));
    expect(d.result).toBe('conflict');
  });
  it('자기 자신 이름이 exclude_if_received 에 걸려도 제외', () => {
    const d = run([self(M)], track([received('이공계 임시장학금')]));
    expect(d.result).toBe('ok');
  });
});

// --- I3 역방향: 대상 레코드 name 도 비교 ---
describe('역방향 이름 비교 (I3)', () => {
  const rev = (title: string, recordName: string) =>
    judgeDuplicate({
      track: full,
      targetTerm: TERM,
      receipts: [existing(M)],
      tuitionKrw: T,
      targetName: title,
      targetRecordName: recordName,
      lookup: (id) => (id === 'merit' ? published([track([received('국가우수장학금(이공계)')])]) : undefined),
    });
  it('공고 제목은 다르지만 레코드 name 이 상대의 제외 대상과 exact → canceled', () => {
    expect(rev('2026-2 신규 장학 안내', '국가우수(이공계)장학금').affectsExisting[0]?.effect).toBe('canceled');
  });
  it('제목은 부분 일치뿐이고 레코드 name 이 exact → 더 강한 일치(canceled)', () => {
    expect(rev('국가우수장학금 안내', '국가우수장학금(이공계)').affectsExisting[0]?.effect).toBe('canceled');
  });
  it('제목이 exact 이고 레코드 name 은 무관 → canceled', () => {
    expect(rev('국가우수장학금(이공계)', '다른 이름').affectsExisting[0]?.effect).toBe('canceled');
  });
});

describe('이름 비교 비용', () => {
  const RECORDS = 1440;
  const receipts = (nameLength: number): Receipt[] =>
    Array.from({ length: 30 }, (_, i) =>
      rc(M, { name: `가나다라 마바사${i} `.repeat(nameLength).slice(0, nameLength) }),
    );

  it('수혜 30개·긴 이름이어도 공고 1,440건을 오래 붙잡지 않는다', () => {
    const list = receipts(1000);
    const started = performance.now();
    for (let i = 0; i < RECORDS; i++) {
      judgeDuplicate({
        track: track([received('국가우수장학금(이공계)', `교내 장학금 ${i}`)]),
        targetTerm: TERM,
        receipts: list,
        tuitionKrw: T,
        lookup: noLookup,
      });
    }
    // 이름을 매번 정규화하면 3초 넘게 걸린다 (기억하면 0.1초 안팎)
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('기억한 이름이 상한을 넘어 비워져도 결과는 같다', () => {
    const pair = () => matchName('국가우수장학금(이공계)', '이공계 국가우수장학금');
    expect(pair()).toBe('exact');
    for (let i = 0; i < 100; i++) matchName(`이름${i} `.repeat(1000), '다른 장학금');
    expect(pair()).toBe('exact');
    // 상한보다 긴 이름 하나도 정상 비교
    const huge = '가'.repeat(300_000);
    expect(matchName(huge, huge.slice(1))).toBe('partial');
    expect(matchName(huge, '나다')).toBe('none');
  });
});
