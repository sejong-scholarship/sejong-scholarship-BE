import type { DepartmentIndex } from '../matching/index.js';

export interface PortalPrefill {
  departments: string[];
  gradeLevel?: number;
  enrollmentStatus?: 'enrolled' | 'on_leave';
}

const squash = (s: string): string => s.replace(/\s+/g, '');

// 학과 이름·별칭 → 코드 (공백 제거 후 비교). 못 찾으면 빈 배열. 쉼표로 이은 복수 소속은 각각 찾는다.
export function departmentCodesFor(
  major: string,
  departments: DepartmentIndex,
): string[] {
  const byName = new Map<string, string>();
  // 별칭을 먼저 넣고 정식 이름으로 덮어써 이름이 우선하게 한다
  for (const d of departments.values())
    for (const a of d.aliases ?? []) byName.set(squash(a), d.code);
  for (const d of departments.values()) byName.set(squash(d.name), d.code);
  const whole = byName.get(squash(major));
  if (whole) return [whole];
  const codes = major
    .split(',')
    .map((part) => byName.get(squash(part)))
    .filter((c): c is string => c !== undefined);
  return [...new Set(codes)];
}

// "3학년" → 3 (1~6만). 해석 못 하면 undefined.
export function gradeLevelOf(grade: string): number | undefined {
  const m = /^\s*([1-6])\s*(학년)?\s*$/.exec(grade);
  return m ? Number(m[1]) : undefined;
}

// 재학·휴학만 인증 대상. 그 밖(졸업·제적·수료 등)은 'not_enrolled', 값이 비었으면 'unknown'(예상 못 한 응답).
export function enrollmentOf(
  status: string,
): 'enrolled' | 'on_leave' | 'not_enrolled' | 'unknown' {
  const s = squash(status);
  if (s === '') return 'unknown';
  if (s === '재학' || s === '재학생') return 'enrolled';
  if (s === '휴학' || s === '휴학생') return 'on_leave';
  return 'not_enrolled';
}
