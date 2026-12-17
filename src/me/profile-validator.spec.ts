import { ApiException } from '../common/api-exception.js';
import { validateProfile } from './profile-validator.js';

const valid = () => ({
  enrollment_status: 'enrolled',
  grade_level: 3,
  departments: ['CSE'],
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
    expect(codeOf(() => validateProfile({ ...valid(), extra: 1 }))).toBe(
      'VALIDATION_FAILED',
    );
    expect(codeOf(() => validateProfile({ ...valid(), grade_level: 9 }))).toBe(
      'VALIDATION_FAILED',
    );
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
    expect(codeOf(() => validateProfile(data))).toBe(
      'SENSITIVE_FIELD_REJECTED',
    );
  });

  it('소득분위·특수자격 키는 깊이와 상관없이 거부', () => {
    const data = { ...valid(), receipts: [{ income_bracket: 1 }] };
    expect(codeOf(() => validateProfile(data))).toBe(
      'SENSITIVE_FIELD_REJECTED',
    );
    expect(
      codeOf(() => validateProfile({ ...valid(), special_status: [] })),
    ).toBe('SENSITIVE_FIELD_REJECTED');
  });
});
