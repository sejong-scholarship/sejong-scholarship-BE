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

// 중복수혜 판정(4주차) 전 보호 규칙: 프로필 receipts 가 비어 있지 않고 해당 유형에 allowed 가 아닌
// duplicate_rule 이 있으면 eligible 을 check_needed 로 낮춘다. 아래는 이 규칙 기준으로 손으로 정한 기대값이다
// (fixture 의 expected.result 는 4주차 중복수혜 판정 결과라 여기서는 다르다).
// receipts 가 없는 케이스는 fixture expected.result 그대로 검증한다.
const DUP_EXPECTED: Record<string, { result: string; byTrack?: string[] }> = {
  J08: { result: 'check_needed' },
  J09: { result: 'check_needed' }, // fixture: ineligible (전액 수혜자 제외)
  J10: { result: 'check_needed' }, // fixture: check_needed
  J11: { result: 'check_needed' }, // fixture: eligible (다른 학기 수혜지만 4주차 전에는 확인 필요)
  J12: { result: 'check_needed' }, // fixture: ineligible (등록금 초과)
  J16: { result: 'check_needed' }, // fixture: ineligible (exclude_if_received)
  J17: { result: 'eligible', byTrack: ['check_needed', 'eligible'] }, // 가: 규칙 있음, 나: allowed 뿐
  J18: { result: 'eligible', byTrack: ['check_needed', 'eligible'] }, // fixture 가: ineligible
  J19: { result: 'check_needed' }, // fixture: eligible (역방향 영향은 4주차)
};

describe('판정 케이스 20개', () => {
  it('케이스가 20개 있다', () => {
    expect(cases.map((c) => c.id)).toHaveLength(20);
  });

  for (const c of cases) {
    const tagged = c.id in DUP_EXPECTED;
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
      const dup = DUP_EXPECTED[c.id];
      expect(judgment.result).toBe(dup ? dup.result : c.expected.result);
      if (dup?.byTrack) {
        expect(judgment.byTrack?.map((t) => t.result)).toEqual(dup.byTrack);
      } else if (c.expected.by_track) {
        expect(judgment.byTrack?.map((t) => t.track)).toEqual(c.expected.by_track.map((t) => t.track));
      } else {
        expect(judgment.byTrack !== undefined).toBe(record.track_selection === 'one_of');
      }
      // receipts 가 있는 케이스의 사유는 result 를 낮춘 경우에만 붙는다
      expect(judgment.resultReason !== undefined).toBe(judgment.result === 'check_needed' && c.id in DUP_EXPECTED);
    });
  }
});
