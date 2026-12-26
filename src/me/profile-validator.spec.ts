import { ApiException } from '../common/api-exception.js';
import { loadDepartments } from '../matching/departments.js';
import { validateProfile } from './profile-validator.js';

const valid = () => ({
  enrollment_status: 'enrolled',
  grade_level: 3,
  departments: ['computer_science'],
  terms: [
    {
      year: 2026,
      semester: 1,
      status: 'enrolled',
      regular: true,
      gpa: 4.0,
      credits: 18,
    },
  ],
  receipts: [
    {
      name: '국가장학금',
      term: { year: 2026, semester: 1 },
      nature: 'tuition',
    },
  ],
  residence: { sido: '서울', sigungu: '광진구' },
});

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as ApiException).code;
  }
}

describe('validateProfile', () => {
  it('올바른 프로필은 통과', () => {
    const data = valid();
    expect(validateProfile(data)).toBe(data);
  });

  it('필수 항목 누락 → VALIDATION_FAILED', () => {
    const { terms: _terms, ...rest } = valid();
    expect(codeOf(() => validateProfile(rest))).toBe('VALIDATION_FAILED');
  });

  it('알 수 없는 키 · 범위 밖 값 → VALIDATION_FAILED', () => {
    expect(codeOf(() => validateProfile({ ...valid(), extra: 1 }))).toBe('VALIDATION_FAILED');
    expect(codeOf(() => validateProfile({ ...valid(), grade_level: 9 }))).toBe('VALIDATION_FAILED');
  });

  it('배열·null·문자열은 거부', () => {
    expect(codeOf(() => validateProfile([]))).toBe('VALIDATION_FAILED');
    expect(codeOf(() => validateProfile(null))).toBe('VALIDATION_FAILED');
  });

  it('휴학 학기에 성적이 있으면 거부 (스키마 if/then)', () => {
    const data = valid();
    data.terms = [
      {
        year: 2026,
        semester: 1,
        status: 'on_leave',
        regular: true,
        gpa: 4.0,
      } as never,
    ];
    expect(codeOf(() => validateProfile(data))).toBe('VALIDATION_FAILED');
  });

  it('client_only가 있으면 SENSITIVE_FIELD_REJECTED', () => {
    const data = { ...valid(), client_only: { income_bracket: 3 } };
    expect(codeOf(() => validateProfile(data))).toBe('SENSITIVE_FIELD_REJECTED');
  });

  it('소득분위·특수자격 키는 깊이와 상관없이 거부', () => {
    const data = { ...valid(), receipts: [{ income_bracket: 1 }] };
    expect(codeOf(() => validateProfile(data))).toBe('SENSITIVE_FIELD_REJECTED');
    expect(codeOf(() => validateProfile({ ...valid(), special_status: [] }))).toBe(
      'SENSITIVE_FIELD_REJECTED',
    );
  });

  it('같은 (year, semester) 정규학기 행이 중복이면 VALIDATION_FAILED', () => {
    const data = valid();
    data.terms.push({ ...data.terms[0], gpa: 3.0 });
    expect(codeOf(() => validateProfile(data))).toBe('VALIDATION_FAILED');
  });

  it('계절학기(regular=false)는 같은 학기 번호와 겹쳐도 통과', () => {
    const data = valid();
    data.terms.push({ ...data.terms[0], regular: false });
    expect(() => validateProfile(data)).not.toThrow();
  });

  it('학과 코드가 data/departments.json 에 없으면 VALIDATION_FAILED', () => {
    expect(codeOf(() => validateProfile({ ...valid(), departments: ['CSE'] }))).toBe('VALIDATION_FAILED');
    expect(
      codeOf(() => validateProfile({ ...valid(), departments: ['computer_science', 'nope'] })),
    ).toBe('VALIDATION_FAILED');
  });
});

describe('validateProfile — 저장 상한', () => {
  const receipts = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      name: `장학금 ${i}`,
      term: { year: 2026, semester: 1 },
      nature: 'tuition',
    }));
  const terms = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      year: 2000 + Math.floor(i / 2),
      semester: (i % 2) + 1,
      status: 'enrolled',
      regular: true,
      gpa: 4.0,
      credits: 18,
    }));
  const departments = (n: number) => [...loadDepartments().keys()].slice(0, n);

  it.each([
    ['receipts', receipts, 30, '수혜 이력은 최대 30개까지 저장할 수 있습니다'],
    ['terms', terms, 30, '학기 성적은 최대 30개까지 저장할 수 있습니다'],
    ['departments', departments, 5, '학과는 최대 5개까지 저장할 수 있습니다'],
  ] as const)('%s 상한까지는 저장, 하나 더면 400', (key, make, max, message) => {
    const ok = { ...valid(), [key]: make(max) };
    expect(ok[key]).toHaveLength(max);
    expect(validateProfile(ok)).toBe(ok);
    const over = { ...valid(), [key]: make(max + 1) };
    expect(() => validateProfile(over)).toThrow(message);
    expect(codeOf(() => validateProfile(over))).toBe('VALIDATION_FAILED');
  });
});
