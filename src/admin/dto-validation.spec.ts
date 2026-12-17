import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCollectionRunDto } from './collection-runs/create-collection-run.dto.js';
import { ListCollectionRunsQueryDto } from './collection-runs/list-collection-runs.query.js';
import { UpdateCollectionScheduleDto } from './collection-schedules/update-collection-schedule.dto.js';

// 앱의 ValidationPipe와 같은 옵션
async function errorsOf<T extends object>(cls: new () => T, plain: unknown) {
  const errors = await validate(plainToInstance(cls, plain) as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return errors.map((e) => e.property);
}

describe('UpdateCollectionScheduleDto — times', () => {
  const ok = (times: unknown) =>
    errorsOf(UpdateCollectionScheduleDto, { enabled: true, times });

  it.each([
    ['00:00'],
    ['07:00', '19:30'],
    ['23:59'],
    ['01:00', '02:00', '03:00', '04:00', '05:00', '06:00'],
  ])('%s 허용', async (...times) => {
    expect(await ok(times)).toEqual([]);
  });

  it.each([['24:00'], ['7:00'], ['07:60'], ['07:00:00'], ['0700'], [' 07:00']])(
    '%s 거부',
    async (time) => {
      expect(await ok([time])).toEqual(['times']);
    },
  );

  it('비어 있으면 거부', async () => {
    expect(await ok([])).toEqual(['times']);
  });

  it('7개 이상 거부', async () => {
    expect(
      await ok(['01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00']),
    ).toEqual(['times']);
  });

  it('중복 거부', async () => {
    expect(await ok(['07:00', '07:00'])).toEqual(['times']);
  });

  it('enabled 없으면 거부', async () => {
    expect(
      await errorsOf(UpdateCollectionScheduleDto, { times: ['07:00'] }),
    ).toEqual(['enabled']);
  });
});

describe('CreateCollectionRunDto', () => {
  it('최소 본문 허용', async () => {
    expect(
      await errorsOf(CreateCollectionRunDto, { source: 'sejong_board' }),
    ).toEqual([]);
    expect(
      await errorsOf(CreateCollectionRunDto, { source: 'kosaf_api' }),
    ).toEqual([]);
  });

  it('모든 옵션 허용', async () => {
    const body = {
      source: 'sejong_board',
      requestedBy: '이규형',
      options: {
        maxPages: 100,
        since: '2026-12-01',
        onlyNew: false,
        attachments: true,
      },
    };
    expect(await errorsOf(CreateCollectionRunDto, body)).toEqual([]);
  });

  it('모르는 source 거부', async () => {
    expect(
      await errorsOf(CreateCollectionRunDto, { source: 'dreamspon' }),
    ).toEqual(['source']);
  });

  it('requestedBy 30자 초과 거부', async () => {
    const body = { source: 'sejong_board', requestedBy: 'a'.repeat(31) };
    expect(await errorsOf(CreateCollectionRunDto, body)).toEqual([
      'requestedBy',
    ]);
  });

  it.each([
    { maxPages: 0 },
    { maxPages: 101 },
    { maxPages: 1.5 },
    { since: '2026-13-01' },
    { since: '2026-02-30' },
    { since: '2026/12/01' },
    { onlyNew: 'yes' },
    { unknown: 1 },
  ])('잘못된 options %o 거부', async (options) => {
    expect(
      await errorsOf(CreateCollectionRunDto, {
        source: 'sejong_board',
        options,
      }),
    ).toEqual(['options']);
  });
});

describe('ListCollectionRunsQueryDto', () => {
  it('limit 기본 20', () => {
    expect(plainToInstance(ListCollectionRunsQueryDto, {}).limit).toBe(20);
  });

  it('문자열 limit을 숫자로', async () => {
    expect(
      plainToInstance(ListCollectionRunsQueryDto, { limit: '5' }).limit,
    ).toBe(5);
    expect(await errorsOf(ListCollectionRunsQueryDto, { limit: '5' })).toEqual(
      [],
    );
  });

  it.each(['0', '101', 'abc'])('limit=%s 거부', async (limit) => {
    expect(await errorsOf(ListCollectionRunsQueryDto, { limit })).toEqual([
      'limit',
    ]);
  });
});
