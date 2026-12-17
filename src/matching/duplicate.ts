// 중복수혜 판정 (순수 함수). Nest·Prisma에 의존하지 않는다.
// 기준: eligibility-schema-v1.md §7 "판정 세부 (2026-12-17 확정)". 원칙: 모르면 unknown.
import type {
  AffectsExisting,
  DuplicateEffect,
  DuplicateJudgment,
  DuplicateReason,
  DuplicateRule,
  Evidence,
  Nature,
  Receipt,
  RecordInput,
  RecordTrack,
} from './types.js';

/** 이미 받는 장학금의 게시된 공고 레코드 (게시 안 된 공고는 조회 함수가 undefined 를 돌려준다) */
export interface PublishedRecord {
  record: RecordInput;
  /** 공고명. exclude_if_received 이름 비교에 같이 쓴다. */
  title?: string;
}

export interface DuplicateInput {
  /** 지원하려는 공고의 유형(track). 없으면 중복 규칙이 없는 것으로 본다. */
  track: RecordTrack | undefined;
  targetTerm: { year: number; semester: 1 | 2 } | undefined;
  receipts: readonly Receipt[];
  tuitionKrw?: number | undefined;
  /** 서비스 공고(scholarship_id) → 게시 레코드. 한 번에 조회해 둔 맵을 감싼 함수. */
  lookup: (scholarshipId: string) => PublishedRecord | undefined;
  /** 지원하려는 공고 이름 (양방향 검사에서 상대 공고의 exclude_if_received 와 비교) */
  targetName?: string | undefined;
}

const RANK: Record<DuplicateEffect, number> = {
  ok: 0,
  reduced: 1,
  unknown: 2,
  conflict: 3,
};
const worst = (effects: readonly DuplicateEffect[]): DuplicateEffect =>
  effects.reduce<DuplicateEffect>((w, e) => (RANK[e] > RANK[w] ? e : w), 'ok');

/** 중복수혜 결과 선호 순서 (대표 유형 선택용): ok > reduced > unknown > conflict */
export const duplicateRank = (e: DuplicateEffect): number => 3 - RANK[e];

// --- 이름 정규화 ---

/** 공백·괄호 문자·구두점을 없애고 소문자로, 끝의 "장학금"을 뗀다. 괄호 안 내용은 남긴다 (이공계/인문 구분). */
export function normalizeName(name: string): string {
  let s = name.normalize('NFC').toLowerCase();
  s = s.replace(
    /[\s()[\]{}<>（）［］｛｝「」『』〈〉《》·.,，。_\-–—/\\'"`~!?:;]/g,
    '',
  );
  if (s.length > 3 && s.endsWith('장학금')) s = s.slice(0, -3);
  return s;
}

type NameMatch = 'exact' | 'partial' | 'none';
function matchName(a: string, b: string): NameMatch {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (x === '' || y === '') return 'none';
  if (x === y) return 'exact';
  if (x.includes(y) || y.includes(x)) return 'partial';
  return 'none';
}

// --- 금액 ---

/** 장학금 한 건이 비교에 쓰이는 형태 */
interface Other {
  name: string;
  nature: Nature;
  amount: number | null;
  /** 등록금 대비 비율 (모르면 null) */
  ratio: number | null;
}

const knownTuition = (t: number | undefined | null): number | null =>
  typeof t === 'number' && t > 0 ? t : null;

function toOther(r: Receipt, tuition: number | null): Other {
  let amount: number | null = r.amount_krw ?? null;
  let ratio: number | null = null;
  if (amount !== null && tuition !== null) ratio = amount / tuition;
  else if (r.coverage_ratio !== undefined) ratio = r.coverage_ratio;
  if (amount === null && r.coverage_ratio !== undefined && tuition !== null) {
    amount = Math.round(r.coverage_ratio * tuition);
  }
  return { name: r.name, nature: r.nature, amount, ratio };
}

/** 이 장학금(트랙)의 금액 — 등록금성 비교용. 모르면 null. */
export function resolveAmount(
  track: RecordTrack | undefined,
  tuition: number | null,
): number | null {
  const a = track?.amount;
  switch (a?.kind) {
    case 'fixed_krw':
      return typeof a.value === 'number' ? a.value : null;
    case 'tuition_full':
      return tuition;
    case 'tuition_ratio':
      return typeof a.value === 'number' && tuition !== null
        ? Math.round(a.value * tuition)
        : null;
    default:
      return null; // variable · unknown
  }
}

const won = (n: number): string => `${n.toLocaleString('ko-KR')}원`;
const EPS = 1e-9;

// --- 규칙 평가 ---

interface RuleEffect {
  rule: string;
  effect: DuplicateEffect;
  text: string;
  evidence: Evidence | null;
  expectedKrw?: number | null;
  originalKrw?: number | null;
}

interface Variant {
  tuition: Other[];
  living: Other[];
}

interface Ctx {
  rules: readonly DuplicateRule[];
  /** 이 장학금의 금액 (모르면 null) */
  own: number | null;
  tuition: number | null;
  sameTerm: Other[];
  /** exclude_if_received 가 볼 수혜 이름들 (학기 무관) */
  named: Array<{ names: string[] }>;
}

function sumKnown(recs: readonly Other[]): { sum: number; unknown: boolean } {
  let sum = 0;
  let unknown = false;
  for (const r of recs) {
    if (r.amount === null) unknown = true;
    else sum += r.amount;
  }
  return { sum, unknown };
}

function evalSumRule(rule: DuplicateRule, v: Variant, c: Ctx): RuleEffect {
  const base = {
    rule: rule.type ?? 'unknown',
    evidence: rule.evidence ?? null,
  };
  const out = (
    effect: DuplicateEffect,
    text: string,
    extra: Partial<RuleEffect> = {},
  ): RuleEffect => ({
    ...base,
    effect,
    text,
    ...extra,
  });
  const T = c.tuition;

  switch (rule.type) {
    case 'allowed':
      return out('ok', '중복지원 허용');

    case 'exclude_if_other_coverage': {
      const min = rule.min_ratio;
      if (typeof min !== 'number')
        return out('unknown', '제외 기준 비율을 알 수 없어 확인이 필요합니다');
      if (v.tuition.length === 0)
        return out('ok', '같은 학기 등록금성 수혜가 없습니다');
      let sum = 0;
      let missing = false;
      for (const r of v.tuition) {
        if (r.ratio === null) missing = true;
        else sum += r.ratio;
      }
      const pct = (x: number): string => `${Math.round(x * 1000) / 10}%`;
      if (sum >= min - EPS) {
        return out(
          'conflict',
          `등록금성 타장학 ${pct(sum)}${missing ? ' 이상' : ''} 수혜 (기준 ${pct(min)} 이상이면 제외)`,
        );
      }
      if (missing) {
        return out(
          'unknown',
          '수혜 금액 또는 등록금을 알 수 없어 타장학 수혜 비율을 계산할 수 없습니다',
        );
      }
      return out(
        'ok',
        `등록금성 타장학 ${pct(sum)} 수혜 (기준 ${pct(min)} 미만)`,
      );
    }

    case 'tuition_cap_difference': {
      if (v.tuition.length === 0)
        return out(
          'ok',
          '같은 학기 등록금성 수혜가 없어 차액 지급 대상이 아닙니다',
        );
      const { sum, unknown } = sumKnown(v.tuition);
      if (T !== null && c.own !== null && unknown && T - sum <= 0) {
        return out(
          'conflict',
          '등록금성 타장학 수혜가 등록금 이상이라 지급액이 0원이 됩니다',
        );
      }
      if (unknown)
        return out(
          'unknown',
          '타장학 수혜 금액을 알 수 없어 차액을 계산할 수 없습니다',
        );
      if (T === null) {
        return out(
          'reduced',
          '등록금을 입력하지 않아 금액이 줄어들 수 있습니다 (타장학 수혜자는 등록금 범위 내 차액 지급)',
          {
            expectedKrw: null,
            originalKrw: c.own,
          },
        );
      }
      const remain = Math.max(0, T - sum);
      if (c.own === null) {
        if (remain <= 0)
          return out(
            'conflict',
            `등록금(${won(T)}) 범위 안에서 지급할 차액이 없습니다`,
          );
        return out(
          'unknown',
          '이 장학금의 금액이 정해지지 않아 차액을 계산할 수 없습니다',
        );
      }
      if (c.own <= 0) return out('ok', '지급액이 0원인 장학금입니다');
      const expected = Math.min(c.own, remain);
      if (expected <= 0)
        return out(
          'conflict',
          `등록금(${won(T)}) 범위 안에서 지급할 차액이 없습니다 (타장학 ${won(sum)})`,
        );
      if (expected < c.own) {
        return out(
          'reduced',
          `타장학 ${won(sum)} 수혜로 ${won(c.own)} → ${won(expected)} (등록금 ${won(T)} 범위 내 차액)`,
          {
            expectedKrw: expected,
            originalKrw: c.own,
          },
        );
      }
      return out('ok', `등록금(${won(T)}) 범위 안이라 전액 지급됩니다`);
    }

    case 'no_double_support': {
      if (v.tuition.length === 0)
        return out('ok', '같은 학기 등록금성 수혜가 없습니다');
      const { sum, unknown } = sumKnown(v.tuition);
      if (T === null)
        return out(
          'unknown',
          '등록금을 입력하지 않아 이중지원 여부를 판단할 수 없습니다',
        );
      if (sum >= T)
        return out(
          'conflict',
          `등록금성 타장학 ${won(sum)}${unknown ? ' 이상' : ''}이 이미 등록금(${won(T)}) 이상입니다`,
        );
      if (unknown)
        return out(
          'unknown',
          '타장학 수혜 금액을 알 수 없어 이중지원 여부를 판단할 수 없습니다',
        );
      const hasCap = c.rules.some((r) => r.type === 'tuition_cap_difference');
      if (hasCap)
        return out('ok', `등록금성 타장학 ${won(sum)} < 등록금 ${won(T)}`);
      if (c.own === null)
        return out(
          'unknown',
          '이 장학금의 금액이 정해지지 않아 이중지원 여부를 판단할 수 없습니다',
        );
      if (sum + c.own > T) {
        return out(
          'conflict',
          `타장학 ${won(sum)} + 이 장학금 ${won(c.own)}이 등록금(${won(T)})을 넘습니다`,
        );
      }
      return out(
        'ok',
        `타장학 ${won(sum)} + 이 장학금 ${won(c.own)} ≤ 등록금 ${won(T)}`,
      );
    }

    case 'living_cap': {
      const max = rule.max_krw;
      if (typeof max !== 'number')
        return out(
          'unknown',
          '생활비성 상한 금액을 알 수 없어 확인이 필요합니다',
        );
      if (v.living.length === 0)
        return out('ok', '같은 학기 생활비성 수혜가 없습니다');
      const { sum, unknown } = sumKnown(v.living);
      if (sum >= max)
        return out(
          'conflict',
          `생활비성 타장학 ${won(sum)}${unknown ? ' 이상' : ''} 수혜 (상한 ${won(max)})`,
        );
      if (unknown)
        return out(
          'unknown',
          '생활비성 수혜 금액을 알 수 없어 상한 초과 여부를 판단할 수 없습니다',
        );
      return out('ok', `생활비성 타장학 ${won(sum)} < 상한 ${won(max)}`);
    }

    case 'other':
      return out(
        'unknown',
        rule.text
          ? `확인 필요: ${rule.text}`
          : '정형화되지 않은 중복수혜 조건이라 확인이 필요합니다',
      );

    default:
      return out(
        'unknown',
        '지원하지 않는 중복수혜 규칙이라 확인이 필요합니다',
      );
  }
}

function evalReceivedRule(rule: DuplicateRule, c: Ctx): RuleEffect {
  const base = { rule: 'exclude_if_received', evidence: rule.evidence ?? null };
  const names = (rule.names ?? []).filter((n) => normalizeName(n) !== '');
  if (names.length === 0)
    return {
      ...base,
      effect: 'unknown',
      text: '제외 대상 장학금 이름을 알 수 없어 확인이 필요합니다',
    };
  let partial: { have: string; want: string } | undefined;
  for (const r of c.named) {
    for (const have of r.names) {
      for (const want of names) {
        const m = matchName(have, want);
        if (m === 'exact') {
          return {
            ...base,
            effect: 'conflict',
            text: `수혜 이력 "${have}"이(가) 제외 대상 "${want}"에 해당합니다`,
          };
        }
        if (m === 'partial') partial ??= { have, want };
      }
    }
  }
  if (partial) {
    return {
      ...base,
      effect: 'unknown',
      text: `수혜 이력 "${partial.have}"이(가) 제외 대상 "${partial.want}"과(와) 같은 장학금인지 확인이 필요합니다`,
    };
  }
  return {
    ...base,
    effect: 'ok',
    text: '제외 대상 장학금 수혜 이력이 없습니다',
  };
}

/** 한 유형의 규칙을 모두 평가한다. mixed·unknown 성격의 수혜는 어느 쪽으로 보든 같을 때만 확정한다. */
function evaluateRules(c: Ctx): RuleEffect[] {
  const tuition = c.sameTerm.filter((r) => r.nature === 'tuition');
  const living = c.sameTerm.filter((r) => r.nature === 'living');
  const ambiguous = c.sameTerm.filter(
    (r) => r.nature === 'mixed' || r.nature === 'unknown',
  );
  const variants: Variant[] = [{ tuition, living }];
  if (ambiguous.length > 0) {
    variants.push({ tuition: [...tuition, ...ambiguous], living });
    variants.push({ tuition, living: [...living, ...ambiguous] });
  }
  return c.rules.map((rule) => {
    if (rule.type === 'exclude_if_received') return evalReceivedRule(rule, c);
    if (c.sameTerm.length === 0 && rule.type !== 'allowed') {
      return {
        rule: rule.type ?? 'unknown',
        effect: 'ok',
        text: '같은 학기 수혜가 없습니다',
        evidence: rule.evidence ?? null,
      };
    }
    const results = variants.map((v) => evalSumRule(rule, v, c));
    const first = results[0];
    if (first.effect === 'conflict') return first; // 수혜가 더해져도 충돌은 사라지지 않는다
    const same = results.every(
      (r) => r.effect === first.effect && r.expectedKrw === first.expectedKrw,
    );
    if (same) return first;
    return {
      ...first,
      effect: 'unknown',
      text: '수혜 장학금의 성격(혼합·미상)에 따라 결과가 달라질 수 있어 확인이 필요합니다',
      expectedKrw: undefined,
    };
  });
}

function summarize(
  effects: readonly RuleEffect[],
  hasSameTerm: boolean,
  hasRules: boolean,
  own: number | null,
): DuplicateJudgment {
  const reasons: DuplicateReason[] = effects.map((e) => ({
    rule: e.rule,
    effect: e.effect,
    text: e.text,
    evidence: e.evidence,
  }));
  if (!hasRules && hasSameTerm) {
    reasons.push({
      rule: 'none',
      effect: 'unknown',
      text: '공고가 중복수혜 여부를 언급하지 않아 확인이 필요합니다',
      evidence: null,
    });
  }
  const result = worst(reasons.map((r) => r.effect));
  const j: DuplicateJudgment = { result, reasons, affectsExisting: [] };
  if (result === 'reduced') {
    const cap = effects.find((e) => e.effect === 'reduced');
    j.expectedAmountKrw = cap?.expectedKrw ?? null;
    j.originalAmountKrw = cap?.originalKrw ?? own;
  }
  return j;
}

// --- 양방향 (이미 받는 장학금 쪽) ---

function judgeExisting(
  receipt: Receipt,
  index: number,
  published: PublishedRecord,
  input: DuplicateInput,
  sameTerm: Receipt[],
  tuition: number | null,
  newOwn: number | null,
): AffectsExisting | undefined {
  const tracks = published.record.tracks ?? [];
  const hypothetical: Other = {
    name: input.targetName ?? '',
    nature: input.track?.nature ?? 'unknown',
    amount: newOwn,
    ratio: newOwn !== null && tuition !== null ? newOwn / tuition : null,
  };
  const others: Other[] = [
    ...sameTerm
      .filter((r) => r !== sameTerm[index])
      .map((r) => toOther(r, tuition)),
    hypothetical,
  ];
  const named = input.targetName ? [{ names: [input.targetName] }] : [];
  const perTrack = (tracks.length > 0 ? tracks : [undefined]).map((t) => {
    const own = receipt.amount_krw ?? resolveAmount(t, tuition);
    const rules = t?.duplicate_rules ?? [];
    const effects = evaluateRules({
      rules,
      own,
      tuition,
      sameTerm: others,
      named,
    });
    return summarize(effects, true, rules.length > 0, own);
  });
  const first = perTrack[0];
  const same = perTrack.every(
    (d) =>
      d.result === first.result &&
      (d.expectedAmountKrw ?? null) === (first.expectedAmountKrw ?? null),
  );
  const agg: DuplicateJudgment = same
    ? first
    : {
        result: 'unknown',
        reasons: perTrack.flatMap((d) => d.reasons),
        affectsExisting: [],
      };
  if (agg.result === 'ok') return undefined;
  const why =
    agg.reasons.find((r) => r.effect === agg.result) ?? agg.reasons[0];
  const text = same
    ? `"${receipt.name}": ${why?.text ?? ''}`
    : `"${receipt.name}": 공고의 유형마다 결과가 달라 확인이 필요합니다`;
  const base = {
    receiptName: receipt.name,
    scholarshipId: receipt.scholarship_id as string,
    text,
    evidence: same ? (why?.evidence ?? null) : null,
  };
  if (agg.result === 'conflict') return { ...base, effect: 'canceled' };
  if (agg.result === 'reduced')
    return {
      ...base,
      effect: 'reduced',
      expectedAmountKrw: agg.expectedAmountKrw ?? null,
    };
  return { ...base, effect: 'unknown' };
}

// --- 진입점 ---

/** 지원하려는 공고의 한 유형에 대한 중복수혜 판정 (지원하려는 쪽 + 양방향). */
export function judgeDuplicate(input: DuplicateInput): DuplicateJudgment {
  const { track, receipts } = input;
  if (receipts.length === 0)
    return { result: 'ok', reasons: [], affectsExisting: [] };

  const tuition = knownTuition(input.tuitionKrw);
  const term = input.targetTerm;
  if (!term) {
    return {
      result: 'unknown',
      reasons: [
        {
          rule: 'none',
          effect: 'unknown',
          text: '공고 대상 학기를 알 수 없어 같은 학기 수혜를 가릴 수 없습니다',
          evidence: null,
        },
      ],
      affectsExisting: [],
    };
  }
  const sameTermReceipts = receipts.filter(
    (r) => r.term.year === term.year && r.term.semester === term.semester,
  );
  const own = resolveAmount(track, tuition);
  const rules = track?.duplicate_rules ?? [];

  const named = receipts.map((r) => {
    const title = r.scholarship_id
      ? input.lookup(r.scholarship_id)?.title
      : undefined;
    return { names: title ? [r.name, title] : [r.name] };
  });
  const effects = evaluateRules({
    rules,
    own,
    tuition,
    sameTerm: sameTermReceipts.map((r) => toOther(r, tuition)),
    named,
  });
  const dup = summarize(
    effects,
    sameTermReceipts.length > 0,
    rules.length > 0,
    own,
  );

  sameTermReceipts.forEach((r, i) => {
    if (!r.scholarship_id) return;
    const published = input.lookup(r.scholarship_id);
    if (!published) return; // 게시되지 않았거나 없는 공고는 직접 입력과 같게 본다
    const a = judgeExisting(
      r,
      i,
      published,
      input,
      sameTermReceipts,
      tuition,
      own,
    );
    if (a) dup.affectsExisting.push(a);
  });
  return dup;
}
