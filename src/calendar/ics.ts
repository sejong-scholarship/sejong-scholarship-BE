// 공고 레코드 → iCalendar(RFC 5545) 문자열. 외부 라이브러리 없는 순수 함수 (Nest·Prisma import 금지).
// 계약: docs tech/api/calendar.md (CAL-1)

import { createHash } from 'node:crypto';

export interface IcsScheduleStep {
  step?: string;
  start?: string;
  end?: string;
  is_deadline?: boolean;
}

export interface IcsNotice {
  id: string;
  name: string;
  organization: string | null;
  /** 원문 링크 */
  url: string | null;
  /** 금액 한 줄 요약 (예: "100만원") */
  amountSummary: string | null;
  schedule: readonly IcsScheduleStep[];
  /** 공고의 현재 구조화 버전 (scholarship_records.version) → SEQUENCE. 없으면 1 */
  version?: number;
}

const CALENDAR_NAME = '세종 장학 마감';
const PRODID = '-//sejong-scholarship//deadline-calendar//KO';
const DISCLAIMER = '판정은 참고용 — 원문 확인';
const MAX_OCTETS = 75;
const KST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const NO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** TEXT 값 이스케이프: 역슬래시 · 세미콜론 · 쉼표 · 줄바꿈. 그 밖의 제어문자는 뺀다. */
export function escapeText(value: string): string {
  return (
    value
      .replace(/\r\n|\r|\n/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n')
  );
}

/** 접을 때 쪼개면 안 되는 단위로 나눈다: 이스케이프(`\x` 두 글자)는 하나, 나머지는 문자 하나(UTF-8 문자 안 쪼갬). */
function* units(line: string): Generator<string> {
  const chars = Array.from(line);
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === '\\' && i + 1 < chars.length) {
      yield chars[i] + chars[i + 1];
      i++;
    } else {
      yield chars[i];
    }
  }
}

/** 75옥텟 줄 접기. 이어지는 줄은 공백 하나로 시작(그 공백도 75옥텟에 센다). UTF-8 문자와 `\x` 이스케이프는 쪼개지 않는다. */
export function foldLine(line: string): string {
  if (Buffer.byteLength(line, 'utf8') <= MAX_OCTETS) return line;
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const unit of units(line)) {
    const b = Buffer.byteLength(unit, 'utf8');
    const limit = out.length === 0 ? MAX_OCTETS : MAX_OCTETS - 1;
    if (curBytes + b > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
    }
    cur += unit;
    curBytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function formatUtc(d: Date): string {
  return (
    `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function formatDate(d: Date): string {
  return `${pad(d.getUTCFullYear(), 4)}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

type Parsed =
  | { kind: 'date'; day: Date } // UTC 자정으로 표현한 달력 날짜
  | { kind: 'time'; at: Date };

function parseEnd(end: unknown): Parsed | null {
  if (typeof end !== 'string') return null;
  const m = DATE_ONLY.exec(end);
  if (m) {
    const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    // 2026-02-31 같은 없는 날짜는 거른다
    return day.getUTCMonth() === +m[2] - 1 && day.getUTCDate() === +m[3]
      ? { kind: 'date', day }
      : null;
  }
  const iso = WITH_ZONE.test(end)
    ? end
    : NO_OFFSET.test(end)
      ? `${end}+09:00`
      : null;
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : { kind: 'time', at };
}

/** 마감 알림 시각 2개: 마감일 3일 전 09:00 KST, 당일 09:00 KST (시각 포함 마감이 09:00 이하이면 마감 1시간 전). */
function alarmTimes(end: Parsed): [Date, Date] {
  // KST 날짜 d의 09:00 KST = UTC d 00:00
  const kstDayStartMs =
    end.kind === 'date'
      ? end.day.getTime()
      : Math.floor((end.at.getTime() + KST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const sameDay = new Date(kstDayStartMs);
  const early = new Date(kstDayStartMs - 3 * DAY_MS);
  if (end.kind === 'time' && end.at.getTime() <= sameDay.getTime()) {
    return [early, new Date(end.at.getTime() - 3_600_000)];
  }
  return [early, sameDay];
}

function prop(name: string, value: string): string {
  return foldLine(`${name}:${value}`);
}

function describe(n: IcsNotice, stepName: string | undefined): string {
  const lines: string[] = [];
  if (n.organization) lines.push(`기관: ${n.organization}`);
  if (n.amountSummary) lines.push(`금액: ${n.amountSummary}`);
  if (stepName) lines.push(`단계: ${stepName}`);
  if (n.url) lines.push(`원문: ${n.url}`);
  lines.push(DISCLAIMER);
  return lines.join('\n');
}

/** 단계명 정규화(NFC · 앞뒤 공백 제거 · 연속 공백 하나로) 후 SHA-1 앞 8자 */
function stepHash(name: string | undefined): string {
  const norm = (name ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  return createHash('sha1').update(norm).digest('hex').slice(0, 8);
}

/** 단계 배열 위치와 무관한 UID. 마감 단계가 하나뿐이면 `-deadline`, 그 밖에는 단계명 해시(같은 이름은 `-2`…). */
function assignUids(
  n: IcsNotice,
  steps: readonly { step: IcsScheduleStep }[],
): string[] {
  const deadlines = steps.filter((s) => s.step.is_deadline === true).length;
  const seen = new Map<string, number>();
  return steps.map(({ step }) => {
    let key: string;
    if (step.is_deadline === true && deadlines === 1) key = 'deadline';
    else {
      const name = typeof step.step === 'string' ? step.step : undefined;
      const base = `step-${stepHash(name)}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      key = count === 1 ? base : `${base}-${count}`;
    }
    return `${n.id}-${key}@sejong-scholarship`;
  });
}

function eventLines(
  n: IcsNotice,
  uid: string,
  step: IcsScheduleStep,
  now: Date,
): string[] | null {
  const end = parseEnd(step.end);
  if (!end) return null;
  const deadline = step.is_deadline === true;
  const stepName =
    typeof step.step === 'string' && step.step.trim()
      ? step.step.trim()
      : undefined;
  const summary = deadline
    ? `[마감] ${n.name}`
    : stepName
      ? `${n.name} — ${stepName}`
      : n.name;

  const lines = [
    'BEGIN:VEVENT',
    prop('UID', uid),
    `DTSTAMP:${formatUtc(now)}`,
    `SEQUENCE:${n.version ?? 1}`,
  ];
  if (end.kind === 'date') {
    lines.push(
      `DTSTART;VALUE=DATE:${formatDate(end.day)}`,
      `DTEND;VALUE=DATE:${formatDate(new Date(end.day.getTime() + DAY_MS))}`,
    );
  } else {
    // 시각 있는 일정은 길이 0: DTEND 를 넣지 않는다 (RFC 5545 3.6.1)
    lines.push(`DTSTART:${formatUtc(end.at)}`);
  }
  lines.push(
    prop('SUMMARY', escapeText(summary)),
    prop('DESCRIPTION', escapeText(describe(n, stepName))),
  );
  if (n.url) lines.push(prop('URL', n.url.replace(/[\r\n]/g, '')));
  if (deadline) {
    const [early, same] = alarmTimes(end);
    for (const [at, label] of [
      [early, '마감 3일 전'],
      [same, '마감 당일'],
    ] as const) {
      lines.push(
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        prop('DESCRIPTION', escapeText(`${label}: ${n.name}`)),
        `TRIGGER;VALUE=DATE-TIME:${formatUtc(at)}`,
        'END:VALARM',
      );
    }
  }
  lines.push('END:VEVENT');
  return lines;
}

/** 공고 목록 → .ics 본문 (CRLF, 줄 접기 적용). end 없는 단계는 넣지 않는다. */
export function buildIcs(notices: readonly IcsNotice[], now: Date): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    prop('X-WR-CALNAME', escapeText(CALENDAR_NAME)),
    'X-WR-TIMEZONE:Asia/Seoul',
  ];
  for (const n of notices) {
    // end 가 해석되는 단계만 이벤트가 된다
    const steps = n.schedule
      .filter((step) => parseEnd(step.end))
      .map((step) => ({ step }));
    const uids = assignUids(n, steps);
    steps.forEach(({ step }, i) => {
      const ev = eventLines(n, uids[i], step, now);
      if (ev) lines.push(...ev);
    });
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
