import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Prisma } from '@prisma/client';
import {
  type TestContext,
  cleanUsers,
  createTestApp,
  registerAndLogin,
} from './helpers.js';

const profile = (gpa = 3.7) => ({
  enrollment_status: 'enrolled',
  grade_level: 3,
  is_final_year: false,
  within_regular_semesters: true,
  departments: ['computer_science'],
  terms: [
    {
      year: 2026,
      semester: 1,
      status: 'enrolled',
      regular: true,
      gpa,
      credits: 15,
      graded_credits: 15,
    },
  ],
  receipts: [],
});

const q = (text: string) => ({ quote: text });
const gpaCondition = {
  type: 'gpa',
  term: 'prev',
  min: 3.5,
  scale: 4.5,
  evidence: q('직전학기 평점 3.5점 이상'),
};

interface Seed {
  name: string;
  conditions?: unknown[];
  unparsed?: unknown[];
  status?: 'published' | 'hidden' | 'structured';
  withRecord?: boolean;
  extra?: Record<string, unknown>;
}

const recordOf = (o: Seed) => ({
  schema_version: '1',
  notice_type: 'application',
  target_term: { year: 2026, semester: 2 },
  name: o.name,
  organization: '학생지원팀',
  category: 'internal',
  apply_route: 'school',
  schedule: [{ step: '접수', end: '2099-01-01', is_deadline: true, evidence: q('접수') }],
  track_selection: 'single',
  tracks: [{ amount: { kind: 'fixed_krw', value: 1_000_000 }, duplicate_rules: [] }],
  conditions: o.conditions ?? [gpaCondition],
  self_checks: [],
  unparsed: o.unparsed ?? [],
  ...o.extra,
});

describe('Judgments (e2e)', () => {
  let ctx: TestContext;
  let n = 0;

  const clean = async () => {
    await ctx.prisma.notice.updateMany({ data: { currentRecordId: null } });
    await ctx.prisma.scholarshipRecord.deleteMany();
    await ctx.prisma.notice.deleteMany();
  };
  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await cleanUsers(ctx);
    await clean();
  });
  afterAll(async () => {
    await ctx.prisma.user.deleteMany();
    await clean();
    await ctx.app.close();
  });

  async function seed(o: Seed) {
    n += 1;
    const notice = await ctx.prisma.notice.create({
      data: {
        source: 'manual',
        sourceId: `jdg-${n}`,
        title: `원문 ${o.name}`,
        noticeType: 'application',
        bodyText: '본문',
        attachments: [],
        contentHash: 'h',
        status: o.status ?? 'published',
        postedAt: new Date(Date.now() - n * 1000),
        fetchedAt: new Date(),
      },
    });
    if (o.withRecord !== false) {
      const rec = await ctx.prisma.scholarshipRecord.create({
        data: {
          noticeId: notice.id,
          version: 1,
          record: recordOf(o) as Prisma.InputJsonObject,
          structuredBy: 'admin',
        },
      });
      await ctx.prisma.notice.update({
        where: { id: notice.id },
        data: { currentRecordId: rec.id },
      });
    }
    return notice;
  }

  const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
  async function login(email: string, p?: object) {
    const { accessToken } = await registerAndLogin(ctx, email);
    if (p) await ctx.api().put('/me/profile').set(bearer(accessToken)).send(p).expect(200);
    return accessToken;
  }

  it('로그인 없이는 401', async () => {
    const a = await seed({ name: 'A' });
    await ctx.api().get('/me/judgments').expect(401);
    await ctx.api().get(`/me/judgments/${a.id}`).expect(401);
  });

  it('프로필을 저장하지 않았으면 404 PROFILE_NOT_FOUND', async () => {
    const token = await login('noprofile@sju.ac.kr');
    const a = await seed({ name: 'A' });
    for (const path of ['/me/judgments', `/me/judgments/${a.id}`]) {
      const res = await ctx.api().get(path).set(bearer(token)).expect(404);
      expect(res.body.code).toBe('PROFILE_NOT_FOUND');
    }
  });

  it('JDG-1: 게시된 공고(레코드 있음)만 판정하고 profileUpdatedAt 을 내린다', async () => {
    const token = await login('list@sju.ac.kr', profile());
    const pub = await seed({ name: '게시' });
    await seed({ name: '숨김', status: 'hidden' });
    await seed({ name: '구조화만', status: 'structured' });
    await seed({ name: '레코드없음', withRecord: false });
    const res = await ctx.api().get('/me/judgments').set(bearer(token)).expect(200);
    expect(res.body.items.map((i: { scholarshipId: string }) => i.scholarshipId)).toEqual([pub.id]);
    expect(res.body.items[0]).toMatchObject({ result: 'eligible', deadlinePassed: false });
    expect(res.body.items[0].conditions[0]).toMatchObject({
      path: 'conditions[0]',
      type: 'gpa',
      state: 'met',
    });
    const profileRow = await ctx.prisma.profile.findFirstOrThrow();
    expect(res.body.profileUpdatedAt).toBe(profileRow.updatedAt.toISOString());
  });

  it('JDG-2: 게시 공고 하나 판정. 숨김·없음·형식 오류 id 는 404 NOT_FOUND', async () => {
    const token = await login('one@sju.ac.kr', profile(3.0));
    const pub = await seed({ name: '게시' });
    const hidden = await seed({ name: '숨김', status: 'hidden' });
    const res = await ctx.api().get(`/me/judgments/${pub.id}`).set(bearer(token)).expect(200);
    expect(res.body).toMatchObject({ scholarshipId: pub.id, result: 'ineligible' });
    expect(res.body.conditions[0].reason).toBe('직전학기(2026-1) 평점 3 < 기준 3.5');
    for (const id of [hidden.id, randomUUID(), 'not-a-uuid']) {
      const r = await ctx.api().get(`/me/judgments/${id}`).set(bearer(token)).expect(404);
      expect(r.body.code).toBe('NOT_FOUND');
    }
  });

  it('남의 프로필은 쓰지 않는다 (각자 저장한 프로필로만 판정)', async () => {
    const high = await login('high@sju.ac.kr', profile(4.0));
    const low = await login('low@sju.ac.kr', profile(2.0));
    const a = await seed({ name: 'A' });
    const get = async (t: string) =>
      (await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(t)).expect(200)).body.result;
    expect(await get(high)).toBe('eligible');
    expect(await get(low)).toBe('ineligible');
    // 프로필이 없는 사람은 다른 사람의 프로필로 판정받지 못한다
    const none = await login('none@sju.ac.kr');
    await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(none)).expect(404);
  });

  it('client_side 조건이 남으면 needs_client 와 criteria, unmet 이 있으면 ineligible', async () => {
    const token = await login('client@sju.ac.kr', profile());
    const a = await seed({
      name: '소득',
      conditions: [
        gpaCondition,
        { type: 'income', basis: 'kosaf_bracket', max: 8, evidence: q('8구간 이하') },
        { type: 'special_status', any_of: ['disabled', 'veteran_family'], evidence: q('장애·보훈') },
      ],
    });
    const b = await seed({
      name: '소득+미달',
      conditions: [{ ...gpaCondition, min: 4.5 }, { type: 'income', basis: 'kosaf_bracket', max: 8 }],
    });
    const res = await ctx.api().get('/me/judgments').set(bearer(token)).expect(200);
    const byId = Object.fromEntries(
      res.body.items.map((i: { scholarshipId: string }) => [i.scholarshipId, i]),
    );
    expect(byId[a.id].result).toBe('needs_client');
    // 목록 항목은 경량: reason·evidence 가 없다
    expect(Object.keys(byId[a.id].conditions[0]).sort()).toEqual(['path', 'state', 'type']);
    expect(byId[a.id]).not.toHaveProperty('selfChecks');
    expect(byId[a.id].conditions[1]).toMatchObject({
      state: 'client_side',
      criteria: { basis: 'kosaf_bracket', max: 8 },
    });
    expect(byId[a.id].conditions[2]).toMatchObject({
      state: 'client_side',
      criteria: { any_of: ['disabled', 'veteran_family'] },
    });
    expect(byId[b.id].result).toBe('ineligible');
  });

  it('unparsed 가 있으면 check_needed (self_checks 는 영향 없음)', async () => {
    const token = await login('unparsed@sju.ac.kr', profile());
    const a = await seed({
      name: '어학',
      unparsed: [{ text: 'TOEIC 800 이상', evidence: q('TOEIC 800 이상') }],
      extra: { self_checks: [{ text: '징계 없음', evidence: q('징계 없음') }] },
    });
    const res = await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(token)).expect(200);
    expect(res.body.result).toBe('check_needed');
    expect(res.body.unparsed).toEqual([{ text: 'TOEIC 800 이상', evidence: q('TOEIC 800 이상') }]);
    expect(res.body.selfChecks).toHaveLength(1);
  });

  it('JDG-1 은 문장 없이 개수만, JDG-2 는 전부 내린다', async () => {
    const token = await login('light@sju.ac.kr', profile());
    const a = await seed({
      name: '경량',
      unparsed: [{ text: 'TOEIC 800 이상', evidence: q('TOEIC 800 이상') }],
      extra: { self_checks: [{ text: '징계 없음', evidence: q('징계 없음') }] },
    });
    const list = await ctx.api().get('/me/judgments').set(bearer(token)).expect(200);
    const item = list.body.items.find((i: { scholarshipId: string }) => i.scholarshipId === a.id);
    expect(item).toMatchObject({ selfChecksCount: 1, unparsedCount: 1, result: 'check_needed' });
    expect(item).not.toHaveProperty('unparsed');
    expect(item).not.toHaveProperty('selfChecks');
    expect(JSON.stringify(item)).not.toContain('TOEIC');
    expect(JSON.stringify(item)).not.toContain('직전학기 평점');
    const detail = await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(token)).expect(200);
    expect(detail.body.conditions[0].reason).toContain('직전학기');
    expect(detail.body.conditions[0].evidence).toEqual(q('직전학기 평점 3.5점 이상'));
    expect(detail.body.unparsed).toHaveLength(1);
  });

  it('판정 목록은 공고 목록과 같은 캐시 컬럼만 읽는다 (본문·첨부 제외)', async () => {
    const token = await login('select@sju.ac.kr', profile());
    await seed({ name: 'A' });
    const spy = vi.spyOn(ctx.prisma.notice, 'findMany');
    await ctx.api().get('/me/judgments').set(bearer(token)).expect(200);
    const args = spy.mock.calls[0][0] as { select?: Record<string, unknown>; include?: unknown };
    spy.mockRestore();
    expect(args.include).toBeUndefined();
    expect(Object.keys(args.select ?? {}).sort()).toEqual(
      ['currentRecord', 'id', 'organization', 'postedAt', 'title', 'url'].sort(),
    );
  });

  describe('중복수혜', () => {
    const T = 4_000_000;
    const cap = { type: 'tuition_cap_difference', evidence: q('타장학금 수혜자는 등록금 범위 내에서 차액 지급') };
    const coverFull = { type: 'exclude_if_other_coverage', min_ratio: 1, evidence: q('타장학금을 전액 수혜한 자') };
    const trackOf = (rules: object[], extra: object = {}) => ({
      amount: { kind: 'fixed_krw', value: 1_000_000 },
      nature: 'tuition',
      duplicate_rules: rules,
      ...extra,
    });
    const received = (extra: object = {}) => ({
      name: '교외 등록금 장학금',
      term: { year: 2026, semester: 2 },
      nature: 'tuition',
      amount_krw: 3_500_000,
      ...extra,
    });
    const dupProfile = (receipts: object[], tuition_krw: number | null = T) => ({
      ...profile(),
      receipts,
      ...(tuition_krw !== null ? { tuition_krw } : {}),
    });

    it('수혜 이력 있는 프로필: JDG-2 는 reduced + 예상 금액 + 근거, JDG-1 은 result·개수만', async () => {
      const token = await login('dup-reduced@sju.ac.kr', dupProfile([received()]));
      const a = await seed({ name: '차액', extra: { tracks: [trackOf([cap, coverFull])] } });
      const detail = (await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(token)).expect(200)).body;
      expect(detail.result).toBe('eligible');
      expect(detail).not.toHaveProperty('duplicatePending');
      expect(detail).not.toHaveProperty('resultReason');
      expect(detail.duplicate).toMatchObject({
        result: 'reduced',
        expectedAmountKrw: 500_000,
        originalAmountKrw: 1_000_000,
        affectsExisting: [],
      });
      expect(detail.duplicate.reasons[0]).toMatchObject({
        rule: 'tuition_cap_difference',
        effect: 'reduced',
        evidence: q('타장학금 수혜자는 등록금 범위 내에서 차액 지급'),
      });
      const list = (await ctx.api().get('/me/judgments').set(bearer(token)).expect(200)).body;
      const item = list.items.find((i: { scholarshipId: string }) => i.scholarshipId === a.id);
      expect(item.duplicate).toEqual({ result: 'reduced', affectsExistingCount: 0 });
      expect(JSON.stringify(item)).not.toContain('타장학금 수혜자는');
      expect(JSON.stringify(item)).not.toContain('expectedAmountKrw');
    });

    it('conflict → ineligible, 등록금 미입력으로 비율을 모르면 unknown → check_needed', async () => {
      const a = await seed({ name: '전액제외', extra: { tracks: [trackOf([coverFull])] } });
      const t1 = await login('dup-conflict@sju.ac.kr', dupProfile([received({ amount_krw: T })]));
      const r1 = (await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(t1)).expect(200)).body;
      expect(r1).toMatchObject({ result: 'ineligible', duplicate: { result: 'conflict' } });
      const t2 = await login('dup-unknown@sju.ac.kr', dupProfile([received()], null));
      const r2 = (await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(t2)).expect(200)).body;
      expect(r2).toMatchObject({ result: 'check_needed', duplicate: { result: 'unknown' } });
    });

    it('양방향: 서비스 공고를 수혜로 고른 경우 그 공고의 규칙으로 영향을 계산하고, 이미 받는 장학금 조회는 한 번', async () => {
      const merit = await seed({
        name: '성적향상',
        extra: { tracks: [trackOf([cap, coverFull])] },
      });
      const stem = await seed({
        name: '이공계',
        extra: { tracks: [trackOf([{ type: 'allowed' }], { amount: { kind: 'tuition_full' } })] },
      });
      const token = await login(
        'dup-both@sju.ac.kr',
        dupProfile([
          received({ name: '성적향상 장학금', scholarship_id: merit.id, amount_krw: 1_000_000 }),
        ]),
      );
      const spy = vi.spyOn(ctx.prisma.notice, 'findMany');
      const detail = (await ctx.api().get(`/me/judgments/${stem.id}`).set(bearer(token)).expect(200)).body;
      // JDG-2: 본 공고 1회 + 이미 받는 장학금 레코드 1회 (findFirst 1 + findMany 1)
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
      expect(detail.result).toBe('eligible');
      expect(detail.duplicate.result).toBe('ok');
      expect(detail.duplicate.affectsExisting).toHaveLength(1);
      expect(detail.duplicate.affectsExisting[0]).toMatchObject({
        receiptName: '성적향상 장학금',
        scholarshipId: merit.id,
        effect: 'canceled',
        evidence: q('타장학금 수혜자는 등록금 범위 내에서 차액 지급'),
      });
      const list = (await ctx.api().get('/me/judgments').set(bearer(token)).expect(200)).body;
      const byId = Object.fromEntries(list.items.map((i: { scholarshipId: string }) => [i.scholarshipId, i]));
      expect(byId[stem.id].duplicate).toEqual({ result: 'ok', affectsExistingCount: 1 });
    });

    it('게시되지 않은 공고를 수혜로 골랐으면 직접 입력처럼 취급(양방향 영향 없음)', async () => {
      const hidden = await seed({ name: '숨김', status: 'hidden', extra: { tracks: [trackOf([cap])] } });
      const stem = await seed({
        name: '이공계',
        extra: { tracks: [trackOf([{ type: 'allowed' }], { amount: { kind: 'tuition_full' } })] },
      });
      const token = await login(
        'dup-hidden@sju.ac.kr',
        dupProfile([received({ scholarship_id: hidden.id })]),
      );
      const d = (await ctx.api().get(`/me/judgments/${stem.id}`).set(bearer(token)).expect(200)).body;
      expect(d.duplicate.affectsExisting).toEqual([]);
    });

    it('one_of: JDG-1 byTrack 에 트랙별 duplicate.result 와 개수만', async () => {
      const a = await seed({
        name: '두 유형',
        extra: {
          track_selection: 'one_of',
          tracks: [
            trackOf([{ type: 'allowed' }, coverFull], { name: '등록금', amount: { kind: 'tuition_full' } }),
            trackOf([{ type: 'allowed' }], { name: '생활비', nature: 'living' }),
          ],
        },
      });
      const token = await login('dup-track@sju.ac.kr', dupProfile([received({ amount_krw: T })]));
      const list = (await ctx.api().get('/me/judgments').set(bearer(token)).expect(200)).body;
      const item = list.items.find((i: { scholarshipId: string }) => i.scholarshipId === a.id);
      expect(item.byTrack).toEqual([
        { track: 0, name: '등록금', result: 'ineligible', duplicate: { result: 'conflict', affectsExistingCount: 0 } },
        { track: 1, name: '생활비', result: 'eligible', duplicate: { result: 'ok', affectsExistingCount: 0 } },
      ]);
      expect(item.result).toBe('eligible');
    });

    it('JDG-2 의 모든 조건에 criteria, JDG-1 은 client_side 만', async () => {
      const token = await login('dup-criteria@sju.ac.kr', profile());
      const a = await seed({
        name: '기준값',
        conditions: [gpaCondition, { type: 'grade_level', values: [3], basis: 'current' }],
      });
      const d = (await ctx.api().get(`/me/judgments/${a.id}`).set(bearer(token)).expect(200)).body;
      expect(d.conditions[0].criteria).toEqual({ term: 'prev', min: 3.5, scale: 4.5 });
      expect(d.conditions[1].criteria).toEqual({ values: [3], basis: 'current' });
      const list = (await ctx.api().get('/me/judgments').set(bearer(token)).expect(200)).body;
      expect(list.items[0].conditions.every((c: object) => !('criteria' in c))).toBe(true);
    });
  });

  it('레코드 하나가 깨져도 목록은 나오고 그 공고만 check_needed', async () => {
    const token = await login('broken@sju.ac.kr', profile());
    const ok = await seed({ name: 'OK' });
    const bad = await seed({ name: 'BAD', extra: { conditions: [{ any_of: 'oops' }] } });
    const res = await ctx.api().get('/me/judgments').set(bearer(token)).expect(200);
    const byId = Object.fromEntries(
      res.body.items.map((i: { scholarshipId: string; result: string }) => [i.scholarshipId, i.result]),
    );
    expect(byId).toEqual({ [ok.id]: 'eligible', [bad.id]: 'check_needed' });
  });

  it('게시 공고 1,000건 목록 판정: 응답 크기·시간 (참고 측정)', async () => {
    const token = await login('bulk@sju.ac.kr', profile());
    const COUNT = 1000;
    const notices = Array.from({ length: COUNT }, (_, i) => ({
      id: randomUUID(),
      source: 'manual',
      sourceId: `bulk-${i}`,
      title: `대량 ${i}`,
      noticeType: 'application' as const,
      bodyText: '본문',
      attachments: [],
      contentHash: 'h',
      status: 'published' as const,
      postedAt: new Date(Date.now() - i * 1000),
      fetchedAt: new Date(),
    }));
    await ctx.prisma.notice.createMany({ data: notices });
    // 조건 6개(any_of 포함)와 근거 문장이 있는 현실적인 크기의 레코드
    const conditions = [
      { type: 'enrollment', statuses: ['enrolled'], within_regular_semesters: true, evidence: q('정규학기 이내 재학중인 자') },
      { type: 'grade_level', values: [3], basis: 'current', evidence: q('3학년 재학생') },
      { type: 'department', fields: ['natural', 'engineering'], evidence: q('이공계열(자연과학 및 공학계열)') },
      gpaCondition,
      { type: 'credits', term: 'prev', min: 15, scope: 'all', overrides: { final_year: { min: 10 } }, evidence: q('직전학기 15학점 이상 취득') },
      {
        any_of: [
          [{ type: 'percentile_score', term: 'specific', year: 2026, semester: 1, min: 87, evidence: q('백분위 87점 이상') }],
          [{ type: 'income', basis: 'kosaf_bracket', max: 8, evidence: q('8구간 이하') }],
        ],
        evidence: q('백분위 87점 이상 또는 8구간 이하'),
      },
    ];
    await ctx.prisma.scholarshipRecord.createMany({
      data: notices.map((nt, i) => ({
        noticeId: nt.id,
        version: 1,
        record: recordOf({ name: `대량 ${i}`, conditions }) as Prisma.InputJsonObject,
        structuredBy: 'admin' as const,
      })),
    });
    await ctx.prisma.$executeRaw`
      UPDATE notices n SET current_record_id = r.id
      FROM scholarship_records r WHERE r.notice_id = n.id AND n.source_id LIKE 'bulk-%'`;

    const timings: number[] = [];
    let bytes = 0;
    let gzipBytes = 0;
    let encoding = '';
    let count = 0;
    for (let i = 0; i < 3; i++) {
      const start = performance.now();
      const res = await ctx.api().get('/me/judgments').set(bearer(token)).expect(200);
      timings.push(Math.round(performance.now() - start));
      bytes = Buffer.byteLength(JSON.stringify(res.body));
      gzipBytes = gzipSync(JSON.stringify(res.body)).length;
      encoding = String(res.headers['content-encoding'] ?? '없음');
      count = res.body.items.length;
    }
    console.log(
      `[성능] 게시 ${COUNT}건 GET /me/judgments: ${timings.join('ms, ')}ms (3회), 응답 ${(bytes / 1024).toFixed(0)}KB (gzip ${(gzipBytes / 1024).toFixed(0)}KB, content-encoding ${encoding}), items ${count}`,
    );
    expect(count).toBe(COUNT);
    expect(encoding).toBe('gzip');
    // 대략적인 상한만 확인 (CI 편차를 감안해 넉넉하게)
    expect(Math.min(...timings)).toBeLessThan(3000);
    expect(bytes).toBeLessThan(5 * 1024 * 1024);
  }, 60_000);
});
