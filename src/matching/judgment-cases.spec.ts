import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  judgeRecord,
  loadDepartments,
  type ProfileInput,
  type PublishedRecord,
  type RecordInput,
} from './index.js';

// 판정 케이스 20개 (pipeline fixtures/judgment 사본, test/fixtures/README.md 참고).
// result · conditions[].state · duplicate · expected_amount_krw · by_track[] 를 모두 검증한다.
// fixture 의 `duplicate: affects_existing` 은 계약상 result=ok + affectsExisting 비어 있지 않음이다.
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
    duplicate?: string;
    expected_amount_krw?: number;
    affects_existing?: unknown;
    conditions: Array<{ index: number; state: string }>;
    by_track?: Array<{ track: number; result: string; duplicate?: string }>;
  };
}

const cases: Case[] = readdirSync(join(FIXTURES, 'judgment'))
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(FIXTURES, 'judgment', f), 'utf8')) as Case);

const load = (path: string) => JSON.parse(readFileSync(join(FIXTURES, path), 'utf8')) as RecordInput;
const withTitle = (record: RecordInput): PublishedRecord => ({ record, ...(record.name ? { title: record.name } : {}) });

// fixture 기대값과 새 규칙(spec §7)이 다른 경우는 없다. 있으면 여기에 케이스 id → 사유를 적고 BE 기대값을 따로 둔다.
const DIFFERENCES: Record<string, { result?: string; duplicate?: string; reason: string }> = {};

describe('판정 케이스 20개', () => {
  it('케이스가 20개 있다', () => {
    expect(cases.map((c) => c.id)).toHaveLength(20);
  });

  for (const c of cases) {
    it(`${c.id} ${c.description}`, () => {
      const record = load(c.records[c.target]);
      // 케이스의 records 맵 key 가 receipts[].scholarship_id (게시된 공고)
      const lookup = (id: string): PublishedRecord | undefined =>
        c.records[id] ? withTitle(load(c.records[id])) : undefined;
      // 역방향 이름 비교·자기 자신 제외를 검증하도록 대상 이름과 id 를 넘긴다
      const judgment = judgeRecord(record, c.profile, { now: NOW, departments, lookup, targetId: c.target, ...(record.name ? { targetName: record.name } : {}) });
      const diff = DIFFERENCES[c.id];

      for (const e of c.expected.conditions) {
        const found = judgment.conditions.find((j) => j.path === `conditions[${e.index}]`);
        expect(found?.state, `conditions[${e.index}]: ${found?.reason}`).toBe(e.state);
      }
      expect(judgment.result).toBe(diff?.result ?? c.expected.result);

      if (c.expected.duplicate !== undefined) {
        const want = diff?.duplicate ?? c.expected.duplicate;
        if (want === 'affects_existing') {
          expect(judgment.duplicate.result).toBe('ok');
          expect(judgment.duplicate.affectsExisting.length).toBeGreaterThan(0);
        } else {
          expect(judgment.duplicate.result).toBe(want);
          expect(judgment.duplicate.affectsExisting).toHaveLength(0);
        }
      }
      if (c.expected.expected_amount_krw !== undefined) {
        expect(judgment.duplicate.expectedAmountKrw).toBe(c.expected.expected_amount_krw);
      }
      if (c.expected.by_track) {
        expect(judgment.byTrack?.map((t) => [t.track, t.result, t.duplicate.result])).toEqual(
          c.expected.by_track.map((t) => [t.track, t.result, t.duplicate]),
        );
      } else {
        expect(judgment.byTrack !== undefined).toBe(record.track_selection === 'one_of');
      }
    });
  }
});
