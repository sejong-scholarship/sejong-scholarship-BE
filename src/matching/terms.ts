import type { ProfileInput, RecordInput, TermGrade } from './types.js';

type TermKey = { year: number; semester: number };

export const termOrder = (t: TermKey): number => t.year * 10 + t.semester;
export const termLabel = (t: TermKey): string => `${t.year}-${t.semester}`;

/** 정규학기 순번 (연속 정규학기는 1씩 차이). */
const termIndex = (t: TermKey): number => t.year * 2 + (t.semester - 1);
const fromIndex = (i: number): { year: number; semester: 1 | 2 } => ({
  year: Math.floor(i / 2),
  semester: (i % 2 === 0 ? 1 : 2) as 1 | 2,
});
export const previousTerm = (t: TermKey): { year: number; semester: 1 | 2 } => fromIndex(termIndex(t) - 1);
export const nextTerm = (t: TermKey): { year: number; semester: 1 | 2 } => fromIndex(termIndex(t) + 1);

function hasGrade(t: TermGrade): boolean {
  return (
    t.status === 'enrolled' &&
    (t.gpa !== undefined ||
      t.percentile !== undefined ||
      t.credits !== undefined ||
      t.graded_credits !== undefined)
  );
}

const regularRows = (profile: ProfileInput): TermGrade[] => (profile.terms ?? []).filter((t) => t.regular);

/** 같은 (year, semester) 정규학기 행이 둘 이상이면 학기 관련 조건은 판정할 수 없다. */
export function hasDuplicateRegularTerm(profile: ProfileInput): boolean {
  const seen = new Set<number>();
  for (const t of regularRows(profile)) {
    const k = termIndex(t);
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
}

/**
 * 판정 계약: prev·prev2·each_regular·specific 은 regular=true 학기만 쓴다.
 * target_term 이전의 정규학기 중 성적이 있는 학기를 최근 순으로 돌려준다 (휴학 학기는 건너뜀).
 * prev·prev2 선택에는 쓰지 않는다 (findRecentTerms). cumulative·each_regular 계산용이다.
 */
export function gradedRegularTerms(
  profile: ProfileInput,
  target: RecordInput['target_term'],
): TermGrade[] {
  return (profile.terms ?? [])
    .filter((t) => t.regular && hasGrade(t) && (!target || termOrder(t) < termOrder(target)))
    .sort((a, b) => termOrder(b) - termOrder(a));
}

export type RecentTerm = { term: TermGrade } | { missing: string };

/**
 * target_term 직전 정규학기부터 한 학기씩 거슬러 올라가며 count 개의 성적 학기를 고른다.
 * on_leave 행은 건너뛰고, 성적 값이 있는 enrolled 행은 채택한다.
 * 행이 없거나 enrolled 인데 값이 비면 그 시점에서 멈추고 (이후 항목도 전부) missing(학기 라벨)으로 돌려준다.
 */
export function findRecentTerms(
  profile: ProfileInput,
  target: { year: number; semester: number },
  count: number,
): RecentTerm[] {
  const rows = regularRows(profile);
  const out: RecentTerm[] = [];
  let cursor = previousTerm(target);
  let blocked: string | undefined;
  while (out.length < count) {
    if (blocked !== undefined) {
      out.push({ missing: blocked });
      continue;
    }
    const row = rows.find((t) => termIndex(t) === termIndex(cursor));
    if (!row || (row.status === 'enrolled' && !hasGrade(row))) {
      blocked = termLabel(cursor);
      continue;
    }
    if (row.status === 'on_leave') {
      cursor = previousTerm(cursor);
      continue;
    }
    out.push({ term: row });
    cursor = previousTerm(cursor);
  }
  return out;
}

/** target 이전 정규 enrolled 행 중 성적 값이 하나도 없는 학기 라벨 (each_regular 용). */
export function blankEnrolledTerms(profile: ProfileInput, target: { year: number; semester: number }): string[] {
  return regularRows(profile)
    .filter((t) => termOrder(t) < termOrder(target) && t.status === 'enrolled' && !hasGrade(t))
    .sort((a, b) => termOrder(a) - termOrder(b))
    .map(termLabel);
}

export function specificTerm(profile: ProfileInput, year: number, semester: number): TermGrade | undefined {
  return (profile.terms ?? []).find((t) => t.regular && t.year === year && t.semester === semester);
}

/** cumulative 용: 계절학기를 포함한 성적 있는 모든 학기 (target_term 이전). */
export function gradedAllTerms(profile: ProfileInput, target: RecordInput['target_term']): TermGrade[] {
  return (profile.terms ?? []).filter(
    (t) => hasGrade(t) && (!target || termOrder(t) < termOrder(target)),
  );
}

/**
 * 프로필 grade_level 의 기준 학기 R = 프로필 학기 목록(정규·휴학, 계절 제외)의 가장 최근 학기의 다음 정규학기.
 * 목록이 비면 undefined.
 */
export function referenceTerm(profile: ProfileInput): { year: number; semester: 1 | 2 } | undefined {
  const rows = regularRows(profile);
  if (rows.length === 0) return undefined;
  const latest = rows.reduce((a, b) => (termIndex(b) > termIndex(a) ? b : a));
  return nextTerm(latest);
}

/** 대상 학기 T 시점의 학년 = grade_level + (R 다음부터 T 까지 사이의 1학기 개수, T 포함). T 가 R 이전이면 그대로. */
export function gradeAtTerm(
  gradeLevel: number,
  reference: { year: number; semester: number },
  target: { year: number; semester: number },
): number {
  const r = termIndex(reference);
  const t = termIndex(target);
  if (t <= r) return gradeLevel;
  // (r, t] 구간의 짝수 인덱스(=1학기) 개수
  return gradeLevel + (Math.floor(t / 2) - Math.floor(r / 2));
}
