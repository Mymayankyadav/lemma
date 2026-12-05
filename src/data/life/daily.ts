import {liveClient} from '../live/client';
import {validDayKey, shiftDay} from '../../features/calendar/model';

export type DailyLife = {day: string; sleep: number | null; screen: number | null};

export async function readDailyLife(demo: boolean, first: string, days: number): Promise<DailyLife[]> {
  if (!validDayKey(first) || !Number.isInteger(days) || days < 1 || days > 31) throw new Error('Invalid Life date range.');
  const dates = Array.from({length: days}, (_, offset) => shiftDay(first, offset));
  if (demo) return dates.map((day, offset) => ({
    day, sleep: offset % 3 === 2 ? 410 : 455, screen: offset % 3 === 2 ? 175 : 110,
  }));
  const supabase = liveClient();
  const last = dates[dates.length - 1];
  const [health, usage] = await Promise.all([
    supabase.from('life_health_daily').select('day,sleep_minutes').gte('day', first).lte('day', last),
    supabase.from('life_usage_daily').select('day,minutes').gte('day', first).lte('day', last)
      .order('day').order('app_category').limit(1000),
  ]);
  if (health.error || usage.error) throw new Error('Sleep and screen time could not be loaded.');
  const sleepByDay = new Map<string, number | null>((health.data ?? []).map(row => [row.day, row.sleep_minutes]));
  const screenByDay = new Map<string, number>();
  for (const row of usage.data ?? []) screenByDay.set(row.day, (screenByDay.get(row.day) ?? 0) + row.minutes);
  return dates.map(day => ({day, sleep: sleepByDay.get(day) ?? null, screen: screenByDay.get(day) ?? null}));
}
