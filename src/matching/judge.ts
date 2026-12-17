import { earliestDeadline, isOpen } from '../scholarships/record-summary.js';
import { evaluateCondition, type Outcome } from './conditions.js';
import type {
  AnyOfCondition,
  ConditionBase,
  ConditionJudgment,
  ConditionState,
  Evidence,
  Judgment,
  JudgeContext,
  JudgmentResult,
  ProfileInput,
  RecordInput,
  TrackJudgment,
} from './types.js';

export type JudgmentBody = Omit<Judgment, 'scholarshipId'>;

// AND: unmet > client_side > unknown > met.
// client_side 가 unknown 보다 앞서는 이유: 브라우저가 최종 판정을 이어받기 때문 (unmet 만 서버가 확정).
export function andState(states: readonly ConditionState[]): ConditionState {
  if (states.includes('unmet')) return 'unmet';
  if (states.includes('client_side')) return 'client_side';
  if (states.includes('unknown')) return 'unknown';
  return 'met';
}

// OR: 어느 하나 met → met, 전부 unmet → unmet, 그 외 client_side 가 남으면 client_side, 아니면 unknown.
export function orState(states: readonly ConditionState[]): ConditionState {
  if (states.includes('met')) return 'met';
  if (states.length > 0 && states.every((s) => s === 'unmet')) return 'unmet';
  if (states.includes('client_side')) return 'client_side';
  return 'unknown';
}

/** 조건 상태 목록 + unparsed 로 공고 결과를 정한다 (스키마 §6, client_side 는 needs_client). */
export function resultOf(states: readonly ConditionState[], hasUnparsed: boolean): JudgmentResult {
  if (states.includes('unmet')) return 'ineligible';
  if (states.includes('client_side')) return 'needs_client';
  if (states.includes('unknown') || hasUnparsed) return 'check_needed';
  return 'eligible';
}

const RANK: Record<JudgmentResult, number> = {
  eligible: 3,
  needs_client: 2,
  check_needed: 1,
  ineligible: 0,
};

/** 유형(track)별 결과 중 가장 좋은 등급. 금액으로 고르지 않는다. */
export function bestResult(results: readonly JudgmentResult[]): JudgmentResult {
  return results.reduce((best, r) => (RANK[r] > RANK[best] ? r : best), results[0] ?? 'check_needed');
}

// special_status 도 `any_of`(문자열 배열) 키를 쓰므로 type 이 없는 것만 OR 묶음으로 본다.
const isAnyOf = (c: ConditionBase | AnyOfCondition): c is AnyOfCondition =>
  !('type' in c) && Array.isArray(c.any_of);

function toJudgment(path: string, type: string, o: Outcome, evidence?: Evidence): ConditionJudgment {
  const out: ConditionJudgment = { path, type, state: o.state, reason: o.reason, evidence: evidence ?? null };
  if (o.criteria) out.criteria = o.criteria;
  return out;
}

export function judgeRecord(
  record: RecordInput,
  profile: ProfileInput,
  ctx: JudgeContext,
): JudgmentBody {
  const env = { profile, target: record.target_term, ctx };
  const conditions: ConditionJudgment[] = [];
  const topStates: ConditionState[] = [];

  (record.conditions ?? []).forEach((c, i) => {
    const path = `conditions[${i}]`;
    if (!isAnyOf(c)) {
      const j = toJudgment(path, c.type, evaluateCondition(c, env), c.evidence);
      conditions.push(j);
      topStates.push(j.state);
      return;
    }
    // 그룹 안은 AND, 그룹끼리는 OR. 묶음 행 뒤에 멤버 행을 이어 붙인다.
    const groups = c.any_of.map((group, g) =>
      group.map((m, k) =>
        toJudgment(`${path}.any_of[${g}][${k}]`, m.type, evaluateCondition(m, env), m.evidence),
      ),
    );
    const groupStates = groups.map((g) => andState(g.map((m) => m.state)));
    const state = orState(groupStates);
    const reason = anyOfReason(groups, groupStates, state);
    conditions.push({ path, type: 'any_of', state, reason, evidence: c.evidence ?? null });
    for (const g of groups) conditions.push(...g);
    topStates.push(state);
  });

  const unparsed = (record.unparsed ?? []).map((u) => ({ text: u.text, evidence: u.evidence ?? null }));
  // application 이 아닌 공고는 자격 정보가 없으므로 판정할 수 없다
  const notApplication = record.notice_type !== undefined && record.notice_type !== 'application';
  const base = notApplication ? 'check_needed' : resultOf(topStates, unparsed.length > 0);

  const body: JudgmentBody = {
    result: base,
    conditions,
    selfChecks: (record.self_checks ?? []).map((s) => ({ text: s.text, evidence: s.evidence ?? null })),
    unparsed,
    deadlinePassed: !isOpen(earliestDeadline(record.schedule), ctx.now),
  };

  // 유형별 판정: 조건은 공통이고 금액·중복 규칙만 다르다. 중복수혜(4주차) 전에는 유형마다 같은 결과.
  if (record.track_selection === 'one_of' && (record.tracks?.length ?? 0) > 0) {
    const byTrack: TrackJudgment[] = (record.tracks ?? []).map((t, track) => ({
      track,
      ...(t.name !== undefined ? { name: t.name } : {}),
      result: base,
    }));
    body.byTrack = byTrack;
    body.result = bestResult(byTrack.map((t) => t.result));
  }
  return body;
}

function anyOfReason(
  groups: ConditionJudgment[][],
  states: ConditionState[],
  state: ConditionState,
): string {
  if (state === 'met') {
    const g = groups[states.indexOf('met')];
    return `대안 중 하나 충족: ${g.map((m) => m.reason).join(', ')}`;
  }
  const parts = groups.map((g) => {
    const relevant = g.filter((m) => m.state !== 'met');
    const shown = relevant.length > 0 ? relevant : g;
    return shown.map((m) => m.reason).join(', ');
  });
  return parts.join(' 또는 ');
}
