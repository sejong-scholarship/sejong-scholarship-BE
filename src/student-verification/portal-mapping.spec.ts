import { indexDepartments } from '../matching/departments.js';
import {
  departmentCodesFor,
  enrollmentOf,
  gradeLevelOf,
} from './portal-mapping.js';

const index = indexDepartments([
  {
    code: 'computer_science',
    name: '컴퓨터공학과',
    field: 'eng',
    program_years: 4,
    aliases: ['컴공'],
  },
  { code: 'software', name: '소프트웨어학과', field: 'eng', program_years: 4 },
  {
    code: 'english_data_convergence',
    name: '영어데이터융합전공',
    field: 'hum',
    program_years: 4,
    aliases: ['국제학부 영어데이터융합전공'],
  },
]);

describe('departmentCodesFor', () => {
  it('이름 일치', () => {
    expect(departmentCodesFor('컴퓨터공학과', index)).toEqual([
      'computer_science',
    ]);
  });
  it('공백 제거 후 비교', () => {
    expect(departmentCodesFor(' 컴퓨터 공학과 ', index)).toEqual([
      'computer_science',
    ]);
    expect(departmentCodesFor('국제학부  영어데이터융합전공', index)).toEqual([
      'english_data_convergence',
    ]);
  });
  it('별칭 일치', () => {
    expect(departmentCodesFor('컴공', index)).toEqual(['computer_science']);
  });
  it('못 찾으면 빈 배열', () => {
    expect(departmentCodesFor('없는학과', index)).toEqual([]);
    expect(departmentCodesFor('', index)).toEqual([]);
  });
  it('쉼표로 이은 복수 소속은 각각 찾고 못 찾은 것은 뺀다', () => {
    expect(departmentCodesFor('컴퓨터공학과, 소프트웨어학과', index)).toEqual([
      'computer_science',
      'software',
    ]);
    expect(departmentCodesFor('컴퓨터공학과, 없는학과', index)).toEqual([
      'computer_science',
    ]);
  });
});

describe('gradeLevelOf', () => {
  it.each([
    ['3학년', 3],
    ['1', 1],
    [' 4 학년 ', 4],
  ])('%s → %s', (raw, n) => expect(gradeLevelOf(raw)).toBe(n));
  it.each(['', '7학년', '0학년', '졸업', '3학기'])('%s → undefined', (raw) =>
    expect(gradeLevelOf(raw)).toBeUndefined(),
  );
});

describe('enrollmentOf', () => {
  it('재학·휴학·그 밖·빈 값', () => {
    expect(enrollmentOf('재학')).toBe('enrolled');
    expect(enrollmentOf(' 재 학 ')).toBe('enrolled');
    expect(enrollmentOf('휴학')).toBe('on_leave');
    expect(enrollmentOf('졸업')).toBe('not_enrolled');
    expect(enrollmentOf('')).toBe('unknown');
  });
});
