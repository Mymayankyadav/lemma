import {expect, it, vi} from 'vitest';
import {activityWindow, type ActivityItem} from '../../src/data/life/feed';
import type {CalendarBlockRecord, StudyEntryRecord} from '../../src/data/study/contract';
import {useLifeBrief} from '../../src/features/life/brief/read';
import {briefDates, briefRules, lifeContext, narrativePrompt} from '../../src/features/life/brief/rules';
import contract from '../../contracts/v1/life-context.schema.json';

const {activityQuery, from, useQuery} = vi.hoisted(() => {
  const activityQuery = {
    select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({data: [], error: null}),
  };
  const useQuery = vi.fn((_options: {queryFn: () => Promise<unknown>}) => ({data: undefined, isError: false}));
  return {activityQuery, from: vi.fn(() => activityQuery), useQuery};
});
vi.mock(import('@tanstack/react-query'), async importOriginal => {
  const actual = await importOriginal();
  const client = new actual.QueryClient();
  return {...actual, useQuery, useQueryClient: () => client};
});
vi.mock('../../src/data/authBoundary', () => ({authGeneration: () => 0, authOwner: () => 'owner'}));
vi.mock('../../src/data/hooks', () => ({
  useHome: () => ({isError: false}),
  useSettings: () => ({data: {timeZone: 'America/New_York'}, isSuccess: true, isError: false}),
}));
vi.mock('../../src/data/life/daily', () => ({readDailyLife: async () => []}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from})}));
vi.mock('../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../src/data/study', () => ({getStudyApi: () => ({
  listStudyEntries: async () => [], listCalendarBlocks: async () => [],
})}));

const zone = 'America/New_York';
const now = new Date('2026-11-02T15:00:00.000Z');
const block = (id: string, startsAt: string, endsAt: string, status: CalendarBlockRecord['status'] = 'planned'): CalendarBlockRecord =>
  ({id, startsAt, endsAt, status, title: 'Private calendar title', version: 1, kind: 'busy', timeZone: zone});
const life = (id: string, kind: ActivityItem['kind'], occurred_at: string): ActivityItem =>
  ({id, kind, title: 'Private provider title', summary: 'Private provider detail', source: null, occurred_at});
function entry(id: string, start: string, end: string, pause?: [string, string]): StudyEntryRecord {
  return {id, intent: 'Proof practice', source: 'manual', status: 'saved', reflection: null, rating: null, version: 1,
    createdAt: start, updatedAt: end, savedAt: end, intervals: [
      {id: id + '-focus', kind: 'focus', start, end},
      ...(pause ? [{id: id + '-break', kind: 'break' as const, start: pause[0], end: pause[1]}] : []),
    ]};
}

it('compares screen time and study only on matching days and accounts for DST and overlapping study', () => {
  const range = briefDates(now, zone, 'weekly').range;
  expect(range.end).toBe('2026-11-03T05:00:00.000Z');
  expect(range.start).toBe('2026-10-27T04:00:00.000Z');
  const brief = briefRules({period: 'weekly', now, zone, due: 9, entries: [
    entry('one', '2026-11-02T12:00:00Z', '2026-11-02T13:00:00Z', ['2026-11-02T12:15:00Z', '2026-11-02T12:30:00Z']),
    entry('overlap', '2026-11-02T12:40:00Z', '2026-11-02T13:10:00Z'),
    entry('untracked-day', '2026-11-01T11:00:00Z', '2026-11-01T12:00:00Z'),
  ], daily: [{day: '2026-11-02', sleep: 450, screen: 0}, {day: '2026-11-01', sleep: 420, screen: null}],
  blocks: [], rows: []});
  expect(brief.daily).toHaveLength(7);
  expect(brief.logged).toBe(115);
  expect(brief.averageSleep).toBe(435);
  expect(brief.averageStudyOnSleepDays).toBe(58);
  expect(brief.sleepDays).toBe(2);
  expect(brief.comparison).toEqual({days: 1, through: '2026-11-02', screen: 0, study: 55});
});

it('reports only Life activity inside the weekly civil range across a time change and shifted placeholders', () => {
  const report = briefRules({period: 'weekly', now, zone, due: 0, entries: [], daily: [], blocks: [], rows: [
    life('before-week', 'seminar', '2026-10-27T03:59:59.999Z'),
    life('first-midnight', 'seminar', '2026-10-27T04:00:00Z'),
    life('last-exact', 'deadline', '2026-11-03T04:59:59.999Z'),
    life('next-midnight', 'deadline', '2026-11-03T05:00:00Z'),
    {...life('date-only-today', 'seminar', '2026-11-03T05:00:00Z'), schedule_precision: 'date', schedule_date: '2026-11-02'},
    {...life('date-only-tomorrow', 'seminar', '2026-11-03T04:59:59.999Z'), schedule_precision: 'date', schedule_date: '2026-11-03'},
    life('delivery', 'delivery', '2026-10-27T04:00:00Z'),
    life('next-delivery', 'delivery', '2026-11-03T05:00:00Z'),
  ]});
  expect([report.first, report.today]).toEqual(['2026-10-27', '2026-11-02']);
  expect(report.events.map(row => row.id)).toEqual(['first-midnight', 'last-exact', 'date-only-today']);
  expect(report.deliveries.map(row => row.id)).toEqual(['delivery']);
});

it('uses each brief period’s civil and instant bounds before paging live activity', async () => {
  vi.useFakeTimers({now: new Date('2026-12-05T10:00:00Z')});
  try {
    for (const [period, first, endDay] of [
      ['weekly', '2026-11-29', '2026-12-06'],
      ['morning', '2026-12-05', '2026-12-13'],
    ] as const) {
      useLifeBrief(period);
      await useQuery.mock.lastCall![0].queryFn();
      expect(from).toHaveBeenLastCalledWith('life_activity_index_v');
      expect(activityQuery.or).toHaveBeenLastCalledWith(activityWindow(`${first}T05:00:00.000Z`, `${endDay}T05:00:00.000Z`, first, endDay));
      expect(activityQuery.range).toHaveBeenLastCalledWith(0, 99);
      expect(activityQuery.or.mock.invocationCallOrder.at(-1)).toBeLessThan(activityQuery.range.mock.invocationCallOrder.at(-1)!);
    }
    expect(from).not.toHaveBeenCalledWith('life_next_snooze_v');
  } finally {
    vi.useRealTimers();
  }
});

it('shows upcoming calendar and Life items and keeps source text out of the contract-shaped chat result', () => {
  const report = briefRules({period: 'morning', now, zone, due: 3, entries: [], daily: [], blocks: [
    block('past', '2026-11-02T09:00:00Z', '2026-11-02T11:00:00Z'),
    block('next', '2026-11-02T15:30:00Z', '2026-11-02T16:00:00Z'),
    block('cancelled', '2026-11-02T16:00:00Z', '2026-11-02T17:00:00Z', 'cancelled'),
  ], rows: [
    life('parcel', 'delivery', '2026-11-02T11:00:00Z'),
    life('seminar', 'seminar', '2026-11-03T16:00:00Z'),
    life('deadline', 'deadline', '2026-11-02T18:00:00Z'),
    life('far-future', 'seminar', '2026-11-30T18:00:00Z'),
  ]});
  expect(report.calendar.map(row => row.id)).toEqual(['next']);
  expect(report.events.map(row => row.id)).toEqual(['deadline', 'seminar']);
  expect(report.deliveries.map(row => row.id)).toEqual(['parcel']);
  expect(report.averageSleep).toBeNull();
  expect(report.averageStudyOnSleepDays).toBeNull();
  expect(report.comparison).toBeNull();
  const context = lifeContext(report);
  const sectionSchema = contract.$defs.Result.properties.sections;
  expect(context.sections).toHaveLength(sectionSchema.maxItems);
  expect(context.sections.map(row => row.section)).toEqual(sectionSchema.items.properties.section.enum);
  for (const row of context.sections) {
    expect(Object.keys(row)).toEqual(sectionSchema.items.required);
    expect(row.summary.length).toBeLessThanOrEqual(600);
  }
  expect(narrativePrompt(report)).toContain('from the life_context result below');
  expect(narrativePrompt(report)).not.toContain('Private');
});

it('keeps a date-only seminar visible through its local day', () => {
  const report = briefRules({period: 'morning', now, zone, due: 0, entries: [], daily: [], blocks: [], rows: [
    {...life('previous-local-day', 'deadline', '2026-11-02T04:59:00Z'), schedule_precision: 'date'},
    {...life('today-without-time', 'seminar', '2026-11-02T14:00:00Z'), schedule_precision: 'date'},
    {...life('already-ended', 'seminar', '2026-11-02T14:30:00Z'), schedule_precision: 'exact'},
    {...life('upcoming', 'seminar', '2026-11-02T15:30:00Z'), schedule_precision: 'exact'},
  ]});
  expect(report.events.map(row => row.id)).toEqual(['today-without-time', 'upcoming']);
});

it.each([
  ['Pacific/Honolulu', '2026-12-06T20:00:00Z'],
  ['Pacific/Kiritimati', '2026-12-06T01:00:00Z'],
])('keeps announced civil dates after travel to %s', (zone, instant) => {
  const report = briefRules({period: 'morning', now: new Date(instant), zone, due: 0, entries: [], daily: [], blocks: [], rows: [
    {...life('today', 'seminar', '2026-12-06T09:00:00Z'), schedule_precision: 'date', schedule_date: '2026-12-06'},
    {...life('yesterday', 'deadline', '2026-12-05T23:59:00Z'), schedule_precision: 'date', schedule_date: '2026-12-05'},
    {...life('end-of-window', 'seminar', '2026-12-13T09:00:00Z'), schedule_precision: 'date', schedule_date: '2026-12-13'},
    {...life('outside-window', 'seminar', '2026-12-14T00:00:00Z'), schedule_precision: 'date', schedule_date: '2026-12-14'},
  ]});
  expect(report.today).toBe('2026-12-06');
  expect(report.events.map(row => row.id)).toEqual(['today', 'end-of-window']);
});

it('Morning pairs completed-day sleep and screen aggregates with study on that date', () => {
  const brief = briefRules({period: 'morning', now, zone, due: 4, blocks: [], rows: [], entries: [
    entry('today', '2026-11-02T12:00:00Z', '2026-11-02T12:30:00Z'),
    entry('yesterday', '2026-11-01T12:00:00Z', '2026-11-01T13:00:00Z'),
  ], daily: [{day: '2026-11-01', screen: 120, sleep: 450}, {day: '2026-11-02', screen: null, sleep: null}]});
  expect(brief.logged).toBe(30);
  expect(brief.averageSleep).toBe(450);
  expect(brief.averageStudyOnSleepDays).toBe(60);
  expect(brief.sleepThrough).toBe('2026-11-01');
  expect(brief.comparison).toEqual({days: 1, through: '2026-11-01', screen: 120, study: 60});
  expect(lifeContext(brief).sections.find(section => section.section === 'notes')?.summary)
    .toContain('7 h 30 min sleep and 1 h study on 2026-11-01');
});

it('Morning uses the latest available completed sleep within the past week', () => {
  const brief = briefRules({period: 'morning', now, zone, due: 0, blocks: [], rows: [], entries: [
    entry('earlier', '2026-10-31T12:00:00Z', '2026-10-31T12:25:00Z'),
  ], daily: [
    {day: '2026-10-30', sleep: 430, screen: 100},
    {day: '2026-10-31', sleep: 440, screen: null},
    {day: '2026-11-01', sleep: null, screen: null},
    {day: '2026-11-02', sleep: 450, screen: null},
    {day: '2026-11-03', sleep: 460, screen: null},
  ]});
  expect(brief).toMatchObject({sleepThrough: '2026-10-31', averageSleep: 440, averageStudyOnSleepDays: 25, comparison: null});
});

it('compares last night with the middle of at least five earlier nights only',()=>{
  const sleep=(values:(number|null)[])=>briefRules({now:new Date('2026-12-09T10:00:00Z'),period:'morning',zone:'UTC',
    due:0,blocks:[],entries:[],rows:[],daily:values.map((sleep,i)=>({day:'2026-12-0'+(i+1),sleep,screen:null}))});
  const full=sleep([540,415,435,420,415,260,424,380]);
  expect(full.usualSleep).toBe(420);
  expect(full.averageSleep).toBe(380);
  expect(full.sleepThrough).toBe('2026-12-08');
  expect(sleep([null,415,435,420,415,260,424,380]).usualSleep).toBe(418);
  expect(sleep([null,null,null,null,null,420,430,380]).usualSleep).toBeNull();
  expect(sleep([]).usualSleep).toBeNull();
});
