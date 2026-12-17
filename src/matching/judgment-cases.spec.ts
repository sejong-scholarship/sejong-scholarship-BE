import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { judgeRecord, loadDepartments, type ProfileInput, type RecordInput } from './index.js';

// 판정 케이스 20개 (pipeline fixtures/judgment 사본, test/fixtures/README.md 참고).
// 기대값의 result·conditions[].state 는 서버 기준이다. duplicate·expected_amount_krw·by_track[].duplicate 등
// 중복수혜 기대값은 4주차 범위라 검증하지 않는다.
const FIXTURES = join(process.cwd(), 'test', 'fixtures');
const departments = loadDepartments();
const NOW = new Date('2026-10-20T00:00:00+09:00');

interface Case {
  id: string;
  description: string;
  records: Record<string, string>;
  target: string;
  profile: ProfileInput;
  expected: {
    result: string;
    conditions: Array<{ index: number; state: string }>;
    by_track?: Array<{ track: number; result: string }>;
  };
}

const cases: Case[] = readdirSync(join(FIXTURES, 'judgment'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(FIXTURES, 'judgment', f), 'utf8')) as Case);

// 중복수혜 때문에 expected.result 가 조건 판정만의 결과와 달라지는 케이스 → 조건 부분만 검증한다.
const RESULT_DIFFERS_BY_DUPLICATE = new Set(['J09', 'J10', 'J12', 'J16', 'J18']);
// result 는 그대로 검증하지만 duplicate 관련 기대값(reduced·affects_existing 등)이 있는 케이스.
const HAS_DUPLICATE_EXPECTATION = new Set(['J08', 'J19']);

// 조건 상태만으로 낸 결과 (엔진과 별개로 테스트에서 직접 계산)
function resultFromConditionStates(states: string[]): string {
  if (states.includes('unmet')) return 'ineligible';
  if (states.includes('unknown')) return 'check_needed';
  return 'eligible';
}

describe('판정 케이스 20개', () => {
  it('케이스가 20개 있다', () => {
    expect(cases.map((c) => c.id)).toHaveLength(20);
  });

  for (const c of cases) {
    const tagged = RESULT_DIFFERS_BY_DUPLICATE.has(c.id) || HAS_DUPLICATE_EXPECTATION.has(c.id);
    const title = `${c.id} ${c.description}${tagged ? ' [duplicate: 4주차]' : ''}`;

    it(title, () => {
      const record = JSON.parse(
        readFileSync(join(FIXTURES, c.records[c.target]), 'utf8'),
      ) as RecordInput;
      const judgment = judgeRecord(record, c.profile, { now: NOW, departments });

      for (const e of c.expected.conditions) {
        const found = judgment.conditions.find((j) => j.path === `conditions[${e.index}]`);
        expect(found?.state, `conditions[${e.index}]: ${found?.reason}`).toBe(e.state);
      }
      if (RESULT_DIFFERS_BY_DUPLICATE.has(c.id)) {
        // 조건만 보면 나오는 결과. 중복수혜 반영 결과(expected.result)는 4주차에 검증한다.
        expect(judgment.result).toBe(resultFromConditionStates(c.expected.conditions.map((e) => e.state)));
      } else {
        expect(judgment.result).toBe(c.expected.result);
      }
      if (c.expected.by_track) {
        // 유형별 결과의 개수·순서만 검증 (유형별 result 는 중복수혜가 갈라놓는다)
        expect(judgment.byTrack?.map((t) => t.track)).toEqual(c.expected.by_track.map((t) => t.track));
        for (const t of judgment.byTrack ?? []) expect(t.result).toBe(judgment.result);
      } else {
        // by_track 기대값이 없어도 one_of 공고는 유형별 결과를 낸다 (모두 대표 결과와 같다)
        expect(judgment.byTrack !== undefined).toBe(record.track_selection === 'one_of');
        for (const t of judgment.byTrack ?? []) expect(t.result).toBe(judgment.result);
      }
    });
  }
});
