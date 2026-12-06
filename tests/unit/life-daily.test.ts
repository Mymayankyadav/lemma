import {expect, it, vi} from 'vitest';
import {readDailyLife} from '../../src/data/life/daily';

const from = vi.hoisted(() => vi.fn());
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from})}));

type HealthRow = {day: string; sleep_minutes: number | null};
type UsageRow = {day: string; dimension: 'category' | 'app'; key: string; minutes: number};

function mockCaptureRows(usage: UsageRow[], health: HealthRow[] = []) {
  const select = vi.fn().mockReturnThis();
  const order = vi.fn().mockReturnThis();
  const readUsagePage = vi.fn((first: string, last: string, limit: number) => ({
    data: usage.filter(row => row.day >= first && row.day <= last).slice(0, limit), error: null,
  }));
  from.mockImplementation((table: string) => {
    let first = '', last = '';
    return {
      select,
      order,
      gte(column: string, value: string) {
        expect(column).toBe('day');
        first = value;
        return this;
      },
      lte(column: string, value: string) {
        expect(column).toBe('day');
        last = value;
        if (table === 'life_health_daily') {
          return Promise.resolve({data: health.filter(row => row.day >= first && row.day <= last), error: null});
        }
        expect(table).toBe('life_usage_daily');
        return this;
      },
      async limit(limit: number) { return readUsagePage(first, last, limit); },
    };
  });
  return {select, order, readUsagePage};
}

it('reads the capture dimensions and keeps recorded zero distinct from missing usage', async () => {
  const {select, order} = mockCaptureRows([
    {day: '2026-12-01', dimension: 'category', key: 'reading', minutes: 40},
    {day: '2026-12-01', dimension: 'category', key: 'reference', minutes: 20},
    {day: '2026-12-01', dimension: 'app', key: 'example.reader', minutes: 60},
    {day: '2026-12-02', dimension: 'category', key: 'reading', minutes: 25},
    {day: '2026-12-03', dimension: 'app', key: 'example.reader', minutes: 10},
    {day: '2026-12-03', dimension: 'app', key: 'example.dictionary', minutes: 5},
    {day: '2026-12-04', dimension: 'category', key: 'reading', minutes: 0},
    {day: '2026-12-04', dimension: 'app', key: 'example.reader', minutes: 30},
    {day: '2026-12-05', dimension: 'app', key: 'example.reader', minutes: 0},
  ], [{day: '2026-12-01', sleep_minutes: 470}, {day: '2026-12-05', sleep_minutes: 0}]);

  expect(await readDailyLife(false, '2026-12-01', 6)).toEqual([
    {day: '2026-12-01', sleep: 470, screen: 60},
    {day: '2026-12-02', sleep: null, screen: 25},
    {day: '2026-12-03', sleep: null, screen: 15},
    {day: '2026-12-04', sleep: null, screen: 0},
    {day: '2026-12-05', sleep: 0, screen: 0},
    {day: '2026-12-06', sleep: null, screen: null},
  ]);
  expect(select).toHaveBeenCalledWith('day,dimension,minutes');
  expect(order.mock.calls).toEqual([['day'], ['dimension'], ['key'], ['day'], ['dimension'], ['key']]);
});

it('reads all seven days of a full capture without truncating usage at the API limit', async () => {
  const days = Array.from({length: 7}, (_, index) => `2026-12-0${index + 1}`);
  const usage = days.flatMap((day, index) => Array.from({length: 200}, (_, app) => ({
    day, dimension: 'app' as const, key: `example.app${app}`, minutes: index + 1,
  })));
  const {readUsagePage} = mockCaptureRows(usage);

  expect(await readDailyLife(false, days[0], days.length)).toEqual(
    days.map((day, index) => ({day, sleep: null, screen: 200 * (index + 1)})),
  );
  expect(readUsagePage.mock.calls).toEqual([
    ['2026-12-01', '2026-12-05', 1000],
    ['2026-12-06', '2026-12-07', 1000],
  ]);
});
