// OS-F8 VP10 (Q20): the words of the v12 Today body, from the frame today-after.
import {formatDuration} from '../../../lib/format';

/** The dateline: "Monday, 9 November" in the owner's zone. */
export function v12TodayDate(date: Date, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {timeZone: zone, weekday: 'long', day: 'numeric', month: 'long'}).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('weekday')}, ${part('day')} ${part('month')}`;
}

/** "9 minutes", "1 minute", "1 h 5 min". */
export function v12Minutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  return total >= 60 ? formatDuration(total) : total + (total === 1 ? ' minute' : ' minutes');
}

/** The next step's line: "About 9 minutes, before your 15:00 study block." Only says "before" when the step fits. */
export function v12StepLine(minutes: number | undefined, before?: {clock: string; busy: boolean}): string | null {
  if (minutes === undefined) return null;
  const until = before ? `, before your ${before.clock} ${before.busy ? 'commitment' : 'study block'}` : '';
  return `About ${v12Minutes(minutes)}${until}.`;
}

/** Next in your day: "50 min · Planned study" or "1 h · Busy". */
export function v12BlockLine(block: {startsAt: string; endsAt: string; kind: 'study' | 'busy'}): string {
  return formatDuration((Date.parse(block.endsAt) - Date.parse(block.startsAt)) / 60_000) + ' · ' + (block.kind === 'busy' ? 'Busy' : 'Planned study');
}

/** The round may be smaller than the due queue; never present the cap as the total. */
export function reviewRoundTitle(round: number, due: number): string {
  return round < due ? `Review ${round} of ${due} cards` : `Review ${round} ${round === 1 ? 'card' : 'cards'}`;
}

export function wrapUpLine(logged: number): string {
  return formatDuration(logged)+' studied · look back, set up tomorrow';
}
