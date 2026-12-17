// 구조화 레코드(자격요건 스키마 v1)에서 목록·상세용 요약을 뽑는 순수 함수들.

export interface ScheduleStepLike {
  step?: string;
  start?: string;
  end?: string;
  is_deadline?: boolean;
}

export interface TrackLike {
  amount?: { kind?: string; value?: number };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// 날짜만 있는 마감은 그날 끝(23:59:59, Asia/Seoul)까지로 본다.
// 오프셋(Z·±hh:mm) 없는 date-time 도 Asia/Seoul 로 해석한다 (서버 TZ에 의존하지 않기 위해).
const NO_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

function parseEnd(end: unknown): Date | null {
  if (typeof end !== 'string') return null;
  const d = new Date(
    DATE_ONLY.test(end) ? `${end}T23:59:59+09:00` : NO_OFFSET.test(end) ? `${end}+09:00` : end,
  );
  return Number.isNaN(d.getTime()) ? null : d;
}

/** is_deadline 단계의 end 중 가장 이른 것. 없으면 null. */
export function earliestDeadline(schedule: readonly ScheduleStepLike[] | undefined): Date | null {
  let best: Date | null = null;
  for (const step of schedule ?? []) {
    if (step.is_deadline !== true) continue;
    const end = parseEnd(step.end);
    if (end && (!best || end < best)) best = end;
  }
  return best;
}

/** 마감이 없거나 아직 지나지 않았으면 열린 공고. */
export function isOpen(deadline: Date | null, now: Date): boolean {
  return deadline === null || deadline.getTime() >= now.getTime();
}

function formatKrw(value: number): string {
  if (value >= 100_000_000 && value % 100_000_000 === 0) return `${value / 100_000_000}억원`;
  if (value >= 10_000) return `${Number((value / 10_000).toFixed(2))}만원`;
  return `${value}원`;
}

/** tracks의 금액을 한 줄로: "300만원", "100만원~300만원", "등록금 전액 / 200만원". 알 수 없으면 null. */
export function amountSummary(tracks: readonly TrackLike[] | undefined): string | null {
  const fixed: number[] = [];
  const labels: string[] = [];
  for (const { amount } of tracks ?? []) {
    switch (amount?.kind) {
      case 'fixed_krw':
        if (typeof amount.value === 'number') fixed.push(amount.value);
        break;
      case 'tuition_full':
        labels.push('등록금 전액');
        break;
      case 'tuition_ratio':
        if (typeof amount.value === 'number') {
          labels.push(`등록금 ${Math.round(amount.value * 100)}%`);
        }
        break;
      case 'variable':
        labels.push('금액 변동');
        break;
    }
  }
  const parts = [...new Set(labels)];
  if (fixed.length > 0) {
    const min = Math.min(...fixed);
    const max = Math.max(...fixed);
    parts.push(min === max ? formatKrw(min) : `${formatKrw(min)}~${formatKrw(max)}`);
  }
  return parts.length > 0 ? parts.join(' / ') : null;
}
