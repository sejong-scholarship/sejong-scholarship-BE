import { amountSummary, earliestDeadline, isOpen } from './record-summary.js';

describe('earliestDeadline', () => {
  it('is_deadline 단계 end 중 가장 이른 것 (날짜만이면 그날 23:59:59 KST)', () => {
    const schedule = [
      {
        step: '접수',
        start: '2027-01-01',
        end: '2027-01-10',
        is_deadline: true,
      },
      { step: '서류', end: '2027-01-05', is_deadline: true },
      { step: '발표', end: '2027-01-01', is_deadline: false },
    ];
    expect(earliestDeadline(schedule)?.toISOString()).toBe('2027-01-05T14:59:59.000Z');
  });

  it('date-time end는 그대로', () => {
    const d = earliestDeadline([
      { step: 'a', end: '2027-02-01T09:00:00+09:00', is_deadline: true },
    ]);
    expect(d?.toISOString()).toBe('2027-02-01T00:00:00.000Z');
  });

  it('마감 단계가 없거나 end가 없거나 깨졌으면 null', () => {
    expect(earliestDeadline(undefined)).toBeNull();
    expect(earliestDeadline([])).toBeNull();
    expect(earliestDeadline([{ step: 'a', is_deadline: true }])).toBeNull();
    expect(earliestDeadline([{ step: 'a', end: 'soon', is_deadline: true }])).toBeNull();
    expect(earliestDeadline([{ step: 'a', end: '2027-01-01', is_deadline: false }])).toBeNull();
  });
});

describe('isOpen', () => {
  const now = new Date('2027-01-05T00:00:00Z');
  it('마감 없음 · 마감 전 · 마감 시각 정각은 열림, 지나면 닫힘', () => {
    expect(isOpen(null, now)).toBe(true);
    expect(isOpen(new Date('2027-01-06T00:00:00Z'), now)).toBe(true);
    expect(isOpen(now, now)).toBe(true);
    expect(isOpen(new Date('2027-01-04T23:59:59Z'), now)).toBe(false);
  });
});

describe('amountSummary', () => {
  const fixed = (value: number) => ({ amount: { kind: 'fixed_krw', value } });

  it('고정 금액은 만원 단위로', () => {
    expect(amountSummary([fixed(3_000_000)])).toBe('300만원');
    expect(amountSummary([fixed(1_250_000)])).toBe('125만원');
    expect(amountSummary([fixed(500)])).toBe('500원');
    expect(amountSummary([fixed(100_000_000)])).toBe('1억원');
  });

  it('고정 금액이 여러 개면 범위', () => {
    expect(amountSummary([fixed(1_000_000), fixed(3_000_000)])).toBe('100만원~300만원');
    expect(amountSummary([fixed(1_000_000), fixed(1_000_000)])).toBe('100만원');
  });

  it('등록금 전액·비율·변동', () => {
    expect(amountSummary([{ amount: { kind: 'tuition_full' } }])).toBe('등록금 전액');
    expect(amountSummary([{ amount: { kind: 'tuition_ratio', value: 0.5 } }])).toBe('등록금 50%');
    expect(amountSummary([{ amount: { kind: 'variable' } }])).toBe('금액 변동');
  });

  it('종류가 섞이면 " / "로 잇는다, unknown은 건너뜀', () => {
    expect(
      amountSummary([
        { amount: { kind: 'tuition_full' } },
        fixed(2_000_000),
        { amount: { kind: 'unknown' } },
      ]),
    ).toBe('등록금 전액 / 200만원');
  });

  it('트랙이 없거나 모두 unknown이면 null', () => {
    expect(amountSummary(undefined)).toBeNull();
    expect(amountSummary([])).toBeNull();
    expect(amountSummary([{ amount: { kind: 'unknown' } }])).toBeNull();
  });
});
