import type {CalendarBlockRecord} from '../../../data/study/contract';

const utc = (day: string) => new Date(`${day}T12:00:00Z`);
const part = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', ...options}).format(utc(day));

/** V12 (frames cal10-02/03/05): a range in the strip reads day-first, "9–15 Nov", "30 Nov – 6 Dec", and names the
 *  years only when the range leaves the current one ("29 Dec 2026 – 4 Jan 2027"). */
export function v12RangeLabel(from: string, to: string, currentYear = new Date().getFullYear()): string {
  const sameYear = from.slice(0, 4) === to.slice(0, 4), year = sameYear && Number(from.slice(0, 4)) === currentYear;
  const day = (value: string) => String(Number(value.slice(8, 10)));
  if (year && from.slice(0, 7) === to.slice(0, 7)) return `${day(from)}–${day(to)} ${part(to, {month: 'short'})}`;
  const withYear = (value: string) => part(value, year ? {day: 'numeric', month: 'short'} : {day: 'numeric', month: 'short', year: 'numeric'});
  return `${withYear(from)} – ${withYear(to)}`;
}

/** "Monday 9 November": the day card's title (frame cal10-01). */
export function v12DayTitle(day: string): string {
  return part(day, {weekday: 'long', day: 'numeric', month: 'long'}).replace(',', '');
}

/** The day card's two counts: timed blocks, and the minutes of the ones that are not busy time. */
export function v12DaySummary(blocks: readonly CalendarBlockRecord[]): {timed: number; studyMinutes: number} {
  let studyMinutes = 0;
  for (const block of blocks) {
    if (block.kind === 'busy') continue;
    studyMinutes += Math.max(0, Math.round((Date.parse(block.endsAt) - Date.parse(block.startsAt)) / 60000));
  }
  return {timed: blocks.length, studyMinutes};
}

/** The zone's short name for the day card's time column ("IST", "GMT+1"). */
export function zoneShortName(zone: string, at = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {timeZone: zone, timeZoneName: 'short'}).formatToParts(at)
      .find(piece => piece.type === 'timeZoneName')?.value ?? zone;
  } catch {
    return zone;
  }
}
