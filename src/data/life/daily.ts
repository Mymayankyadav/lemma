import {liveClient} from '../live/client';
import {validDayKey, shiftDay} from '../../features/calendar/model';

export type DailyLife = {day: string; sleep: number | null; screen: number | null};
type UsageRow = {day: string; dimension: 'category' | 'app'; minutes: number};

// Capture replaces up to 200 rows per day. Keep each whole day within one 1,000-row response.
const USAGE_DAYS_PER_PAGE = 5;

export async function readDailyLife(demo: boolean, first: string, days: number): Promise<DailyLife[]> {
  if (!validDayKey(first) || !Number.isInteger(days) || days < 1 || days > 31) throw new Error('Invalid Life date range.');
  const dates = Array.from({length: days}, (_, offset) => shiftDay(first, offset));
  if (demo) return dates.map((day, offset) => ({
    day, sleep: offset % 3 === 2 ? 410 : 455, screen: offset % 3 === 2 ? 175 : 110,
  }));
  const supabase = liveClient();
  const last = dates[dates.length - 1];
  const usagePages = [];
  for (let offset = 0; offset < dates.length; offset += USAGE_DAYS_PER_PAGE) {
    const end = Math.min(offset + USAGE_DAYS_PER_PAGE, dates.length) - 1;
    usagePages.push(supabase.from('life_usage_daily').select('day,dimension,minutes')
      .gte('day', dates[offset]).lte('day', dates[end]).order('day').order('dimension').order('key').limit(1000));
  }
  const [health, ...usage] = await Promise.all([
    supabase.from('life_health_daily').select('day,sleep_minutes').gte('day', first).lte('day', last),
    ...usagePages,
  ]);
  if (health.error || usage.some(page => page.error)) throw new Error('Sleep and screen time could not be loaded.');
  const sleepByDay = new Map<string, number | null>((health.data ?? []).map(row => [row.day, row.sleep_minutes]));
  const screenByDay = new Map<string, Partial<Record<UsageRow['dimension'], number>>>();
  const usageRows: UsageRow[] = usage.flatMap(page => page.data ?? []);
  for (const {day, dimension, minutes} of usageRows) {
    const totals = screenByDay.get(day) ?? {};
    totals[dimension] = (totals[dimension] ?? 0) + minutes;
    screenByDay.set(day, totals);
  }
  // Category and app reports can describe the same time. Use one dimension per day.
  return dates.map(day => {
    const totals = screenByDay.get(day);
    return {day, sleep: sleepByDay.get(day) ?? null, screen: totals?.category ?? totals?.app ?? null};
  });
}
