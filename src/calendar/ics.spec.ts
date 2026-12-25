import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ICAL from 'ical.js';
import { buildIcs, escapeText, foldLine, type IcsNotice } from './ics.js';

const NOW = new Date('2026-11-01T03:00:00Z');
const base = (over: Partial<IcsNotice> = {}): IcsNotice => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: '테스트 장학금',
  organization: '학생지원과',
  url: 'https://example.com/a',
  amountSummary: '100만원',
  schedule: [{ step: '접수', end: '2026-11-06', is_deadline: true }],
  ...over,
});

const octets = (s: string) => Buffer.byteLength(s, 'utf8');
const unfold = (s: string) => s.replace(/\r\n[ \t]/g, '');

function parse(ics: string) {
  const comp = new ICAL.Component(ICAL.parse(ics));
  return comp.getAllSubcomponents('vevent');
}

describe('foldLine', () => {
  it('75옥텟 이하는 그대로', () => {
    expect(foldLine('A'.repeat(75))).toBe('A'.repeat(75));
  });

  it('긴 ASCII는 75옥텟씩, 이어지는 줄은 공백으로 시작', () => {
    const lines = foldLine('A'.repeat(200)).split('\r\n');
    expect(lines.every((l) => octets(l) <= 75)).toBe(true);
    expect(lines.slice(1).every((l) => l.startsWith(' '))).toBe(true);
    expect(unfold(lines.join('\r\n'))).toBe('A'.repeat(200));
  });

  it('한글(3옥텟)은 경계에서 쪼개지지 않는다', () => {
    for (const prefix of ['', 'X', 'XX', 'SUMMARY:']) {
      const text = prefix + '가나다라마바사아자차카타파하'.repeat(10);
      const folded = foldLine(text);
      const lines = folded.split('\r\n');
      expect(lines.every((l) => octets(l) <= 75)).toBe(true);
      // 각 줄이 유효한 UTF-8 (대체 문자 없음) 이고 접기를 풀면 원문
      for (const l of lines) expect(l).not.toContain('�');
      expect(unfold(folded)).toBe(text);
    }
  });

  it('4옥텟 문자(이모지)도 쪼개지 않는다', () => {
    const text = '😀'.repeat(60);
    const folded = foldLine(text);
    expect(folded.split('\r\n').every((l) => octets(l) <= 75)).toBe(true);
    expect(unfold(folded)).toBe(text);
  });
});

describe('escapeText', () => {
  it('역슬래시 · 세미콜론 · 쉼표 · 줄바꿈', () => {
    expect(escapeText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
  });
});

describe('buildIcs 구조', () => {
  const ics = buildIcs([base()], NOW);

  it('CRLF 줄바꿈, 모든 줄 75옥텟 이하, 끝은 CRLF', () => {
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const l of ics.split('\r\n'))
      expect(octets(l)).toBeLessThanOrEqual(75);
  });

  it('VCALENDAR 헤더', () => {
    const lines = ics.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines).toContain('CALSCALE:GREGORIAN');
    expect(lines).toContain('METHOD:PUBLISH');
    expect(lines.some((l) => l.startsWith('PRODID:'))).toBe(true);
    expect(unfold(ics)).toContain('X-WR-CALNAME:세종 장학 마감');
  });

  it('빈 목록도 유효한 빈 캘린더', () => {
    const empty = buildIcs([], NOW);
    expect(parse(empty)).toHaveLength(0);
  });
});

describe('VEVENT 날짜 처리', () => {
  it('날짜만 → 종일 이벤트 (DTEND는 다음날)', () => {
    const ics = buildIcs([base()], NOW);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261106\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20261107\r\n');
    const [ev] = parse(ics);
    const start = ev.getFirstPropertyValue('dtstart') as InstanceType<
      typeof ICAL.Time
    >;
    expect(start.isDate).toBe(true);
    expect(`${start.year}-${start.month}-${start.day}`).toBe('2026-11-6');
  });

  it('월말 종일 이벤트의 DTEND는 다음 달 1일', () => {
    const ics = buildIcs(
      [
        base({
          schedule: [{ step: 's', end: '2026-12-31', is_deadline: false }],
        }),
      ],
      NOW,
    );
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
  });

  it('시각 포함(+09:00) → UTC Z, DTEND 없음', () => {
    const ics = buildIcs(
      [
        base({
          schedule: [
            { step: 's', end: '2026-11-06T16:00:00+09:00', is_deadline: false },
          ],
        }),
      ],
      NOW,
    );
    expect(ics).toContain('DTSTART:20261106T070000Z\r\n');
    expect(ics).not.toContain('DTEND');
  });

  it('오프셋 없는 시각은 KST로 본다', () => {
    const ics = buildIcs(
      [
        base({
          schedule: [
            { step: 's', end: '2026-11-06T16:00', is_deadline: false },
          ],
        }),
      ],
      NOW,
    );
    expect(ics).toContain('DTSTART:20261106T070000Z\r\n');
  });

  it('Z 시각은 그대로', () => {
    const ics = buildIcs(
      [
        base({
          schedule: [
            { step: 's', end: '2026-11-06T07:00:00Z', is_deadline: false },
          ],
        }),
      ],
      NOW,
    );
    expect(ics).toContain('DTSTART:20261106T070000Z\r\n');
  });

  it('end가 없거나 해석 못 하는 단계는 생략', () => {
    const ics = buildIcs(
      [
        base({
          schedule: [
            { step: '상시', is_deadline: false },
            { step: '시작만', start: '2026-11-01', is_deadline: false },
            { step: '이상한 값', end: '내일', is_deadline: false },
            { step: '없는 날짜', end: '2026-02-31', is_deadline: false },
            { step: '정상', end: '2026-11-06', is_deadline: false },
          ],
        }),
      ],
      NOW,
    );
    const events = parse(ics);
    expect(events).toHaveLength(1);
    expect(events[0].getFirstPropertyValue('summary')).toBe(
      '테스트 장학금 — 정상',
    );
  });

  it('DTSTAMP는 주어진 now(UTC)', () => {
    expect(buildIcs([base()], NOW)).toContain('DTSTAMP:20261101T030000Z\r\n');
  });
});

describe('VALARM', () => {
  const alarms = (ics: string) =>
    parse(ics).flatMap((ev) =>
      ev.getAllSubcomponents('valarm').map((a) => {
        const t = a.getFirstProperty('trigger');
        return {
          action: a.getFirstPropertyValue('action'),
          value: t?.type,
          at: (t!.getFirstValue() as InstanceType<typeof ICAL.Time>)
            .toJSDate()
            .toISOString(),
        };
      }),
    );

  it('종일 마감: 3일 전 09:00 KST, 당일 09:00 KST (UTC 00:00)', () => {
    const a = alarms(buildIcs([base()], NOW));
    expect(a).toEqual([
      { action: 'DISPLAY', value: 'date-time', at: '2026-11-03T00:00:00.000Z' },
      { action: 'DISPLAY', value: 'date-time', at: '2026-11-06T00:00:00.000Z' },
    ]);
  });

  it('시각 포함 마감(16:00 KST): 같은 날 09:00 KST 기준', () => {
    const a = alarms(
      buildIcs(
        [
          base({
            schedule: [
              {
                step: 's',
                end: '2026-11-06T16:00:00+09:00',
                is_deadline: true,
              },
            ],
          }),
        ],
        NOW,
      ),
    );
    expect(a.map((x) => x.at)).toEqual([
      '2026-11-03T00:00:00.000Z',
      '2026-11-06T00:00:00.000Z',
    ]);
  });

  it('시각 포함 마감이 09:00 이전이면 당일 알림은 마감 1시간 전', () => {
    const a = alarms(
      buildIcs(
        [
          base({
            schedule: [
              {
                step: 's',
                end: '2026-11-06T08:30:00+09:00',
                is_deadline: true,
              },
            ],
          }),
        ],
        NOW,
      ),
    );
    expect(a.map((x) => x.at)).toEqual([
      '2026-11-03T00:00:00.000Z',
      '2026-11-05T22:30:00.000Z',
    ]);
  });

  it('UTC 기준 날짜가 달라지는 KST 새벽 마감도 KST 날짜로 계산', () => {
    // 2026-11-06 00:30 KST = 2026-11-05T15:30Z
    const a = alarms(
      buildIcs(
        [
          base({
            schedule: [
              {
                step: 's',
                end: '2026-11-06T00:30:00+09:00',
                is_deadline: true,
              },
            ],
          }),
        ],
        NOW,
      ),
    );
    expect(a.map((x) => x.at)).toEqual([
      '2026-11-03T00:00:00.000Z',
      '2026-11-05T14:30:00.000Z',
    ]);
  });

  it('is_deadline이 아닌 단계에는 알림이 없다', () => {
    const ics = buildIcs(
      [
        base({
          schedule: [{ step: 's', end: '2026-11-06', is_deadline: false }],
        }),
      ],
      NOW,
    );
    expect(ics).not.toContain('BEGIN:VALARM');
  });
});

describe('foldLine 이스케이프 보존', () => {
  it('\\x 두 글자 사이에서 접지 않는다', () => {
    for (let pad = 60; pad < 80; pad++) {
      const line = 'X:' + 'A'.repeat(pad) + escapeText(',;\\\n'.repeat(20));
      const folded = foldLine(line);
      expect(unfold(folded)).toBe(line);
      for (const l of folded.split('\r\n')) {
        expect(octets(l)).toBeLessThanOrEqual(75);
        // 줄 끝이 홀수 개의 역슬래시로 끝나면 이스케이프가 갈린 것
        expect(/(?<!\\)(\\\\)*\\$/.test(l)).toBe(false);
      }
    }
  });
});

describe('SUMMARY · DESCRIPTION · URL · UID', () => {
  it('마감 단계는 "[마감] 이름", 그 밖은 "이름 — 단계명"', () => {
    const events = parse(
      buildIcs(
        [
          base({
            schedule: [
              { step: '접수', end: '2026-11-06', is_deadline: true },
              { step: '발표', end: '2026-11-20', is_deadline: false },
            ],
          }),
        ],
        NOW,
      ),
    );
    expect(events.map((e) => e.getFirstPropertyValue('summary'))).toEqual([
      '[마감] 테스트 장학금',
      '테스트 장학금 — 발표',
    ]);
  });

  it('DESCRIPTION에 기관 · 금액 · 원문 링크 · 참고용 문구, URL 속성', () => {
    const [ev] = parse(buildIcs([base()], NOW));
    const d = String(ev.getFirstPropertyValue('description'));
    expect(d).toContain('학생지원과');
    expect(d).toContain('100만원');
    expect(d).toContain('https://example.com/a');
    expect(d).toContain('판정은 참고용 — 원문 확인');
    expect(String(ev.getFirstPropertyValue('url'))).toBe(
      'https://example.com/a',
    );
  });

  it('url·기관·금액이 없으면 해당 줄 생략', () => {
    const ics = buildIcs(
      [base({ url: null, organization: null, amountSummary: null })],
      NOW,
    );
    expect(ics).not.toContain('\r\nURL');
    const [ev] = parse(ics);
    const d = String(ev.getFirstPropertyValue('description'));
    expect(d).not.toContain('기관');
    expect(d).toContain('판정은 참고용');
  });

  it('특수문자가 들어간 이름도 왕복 후 그대로', () => {
    const name = '가,나;다\\라\n마 ' + '긴이름'.repeat(30);
    const [ev] = parse(
      buildIcs(
        [
          base({
            name,
            schedule: [{ step: 's', end: '2026-11-06', is_deadline: true }],
          }),
        ],
        NOW,
      ),
    );
    expect(ev.getFirstPropertyValue('summary')).toBe(`[마감] ${name}`);
  });

  const ID = '11111111-1111-4111-8111-111111111111';
  const uids = (n: IcsNotice) =>
    parse(buildIcs([n], NOW)).map(
      (e) => e.getFirstPropertyValue('uid') as string,
    );
  const sha8 = (s: string) =>
    createHash('sha1')
      .update(s.normalize('NFC').trim().replace(/\s+/g, ' '))
      .digest('hex')
      .slice(0, 8);

  it('마감 단계 UID는 {id}-deadline@sejong-scholarship, 내보낼 때마다 같다', () => {
    const n = base({
      schedule: [
        { step: '상시', is_deadline: false },
        { step: '접수', end: '2026-11-06', is_deadline: true },
      ],
    });
    expect(uids(n)).toEqual([`${ID}-deadline@sejong-scholarship`]);
    expect(
      parse(buildIcs([n], new Date('2027-01-01T00:00:00Z'))).map((e) =>
        e.getFirstPropertyValue('uid'),
      ),
    ).toEqual(uids(n));
  });

  it('단계 순서를 바꿔도 단계별 UID 는 그대로', () => {
    const d = { step: '접수', end: '2026-11-06', is_deadline: true };
    const a = { step: '발표', end: '2026-11-20', is_deadline: false };
    const b = { step: '서류', end: '2026-11-10', is_deadline: false };
    const one = uids(base({ schedule: [a, d, b] })).sort();
    const two = uids(base({ schedule: [b, a, d] })).sort();
    expect(one).toEqual(two);
    expect(one).toContain(`${ID}-deadline@sejong-scholarship`);
    expect(one).toContain(`${ID}-step-${sha8('발표')}@sejong-scholarship`);
  });

  it('같은 이름 단계가 여러 개면 두 번째부터 -2, -3', () => {
    const s = { step: '서류', end: '2026-11-10', is_deadline: false };
    expect(uids(base({ schedule: [s, s, s] }))).toEqual([
      `${ID}-step-${sha8('서류')}@sejong-scholarship`,
      `${ID}-step-${sha8('서류')}-2@sejong-scholarship`,
      `${ID}-step-${sha8('서류')}-3@sejong-scholarship`,
    ]);
  });

  it('마감 단계가 둘 이상이면 단계명 UID 를 쓴다', () => {
    const r = uids(
      base({
        schedule: [
          { step: '1차', end: '2026-11-06', is_deadline: true },
          { step: '2차', end: '2026-11-16', is_deadline: true },
        ],
      }),
    );
    expect(r).toEqual([
      `${ID}-step-${sha8('1차')}@sejong-scholarship`,
      `${ID}-step-${sha8('2차')}@sejong-scholarship`,
    ]);
  });

  it('단계명이 없으면 step- 대신 빈 이름의 해시', () => {
    const r = uids(
      base({ schedule: [{ end: '2026-11-06', is_deadline: false }] }),
    );
    expect(r).toEqual([`${ID}-step-${sha8('')}@sejong-scholarship`]);
  });

  it('SEQUENCE 는 공고의 구조화 버전', () => {
    const ics = buildIcs([base({ version: 3 })], NOW);
    expect(parse(ics)[0].getFirstPropertyValue('sequence')).toBe(3);
    expect(
      parse(buildIcs([base()], NOW))[0].getFirstPropertyValue('sequence'),
    ).toBe(1);
  });
});

describe('이공계 예시 레코드 (3단계)', () => {
  const rec = JSON.parse(
    readFileSync(
      new URL(
        '../../test/fixtures/examples/records/stem-temporary-2026-2.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ) as {
    name: string;
    organization: string;
    source: { url: string };
    schedule: IcsNotice['schedule'];
  };

  it('단계마다 VEVENT, 마감 단계에만 알림 2개', () => {
    const ics = buildIcs(
      [
        {
          id: '22222222-2222-4222-8222-222222222222',
          name: rec.name,
          organization: rec.organization,
          url: rec.source.url,
          amountSummary: '등록금 전액',
          schedule: rec.schedule,
        },
      ],
      NOW,
    );
    const events = parse(ics);
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.getAllSubcomponents('valarm').length)).toEqual([
      2, 0, 0,
    ]);
    expect(events[0].getFirstPropertyValue('summary')).toBe(
      '[마감] 2026-2 국가이공계 일시지원 장학금',
    );
    const s0 = events[0].getFirstPropertyValue('dtstart') as InstanceType<
      typeof ICAL.Time
    >;
    expect(s0.toJSDate().toISOString()).toBe('2026-11-25T08:00:00.000Z');
    const s1 = events[1].getFirstPropertyValue('dtstart') as InstanceType<
      typeof ICAL.Time
    >;
    expect(s1.isDate).toBe(true);
    for (const l of ics.split('\r\n'))
      expect(octets(l)).toBeLessThanOrEqual(75);
  });
});
