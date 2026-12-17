import type { ProfileInput, RecordInput, TermGrade } from './types.js';

type TermKey = { year: number; semester: number };

export const termOrder = (t: TermKey): number => t.year * 10 + t.semester;
export const termLabel = (t: TermKey): string => `${t.year}-${t.semester}`;

function hasGrade(t: TermGrade): boolean {
  return (
    t.status === 'enrolled' &&
    (t.gpa !== undefined ||
      t.percentile !== undefined ||
      t.credits !== undefined ||
      t.graded_credits !== undefined)
  );
}

/**
 * 판정 계약: prev·prev2·each_regular·specific 은 regular=true 학기만 쓴다.
 * target_term 이전의 정규학기 중 성적이 있는 학기를 최근 순으로 돌려준다 (휴학 학기는 건너뜀).
 */
export function gradedRegularTerms(
  profile: ProfileInput,
  target: RecordInput['target_term'],
): TermGrade[] {
  return (profile.terms ?? [])
    .filter((t) => t.regular && hasGrade(t) && (!target || termOrder(t) < termOrder(target)))
    .sort((a, b) => termOrder(b) - termOrder(a));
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
