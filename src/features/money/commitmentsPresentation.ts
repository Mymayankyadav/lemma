import { addDays, dayNumber, weekday } from '../../../supabase/functions/_shared/money/stats';
import type { Obligation } from '../../data/money/contract';

export function groupBillCommitments(rows: readonly Obligation[], today: string) {
  const ordered = [...rows].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const through = addDays(today, 7);
  const needs = ordered.filter(row => row.status === 'scheduled' && row.kind !== 'income' && !row.autopay && row.dueOn <= through);
  const dueIds = new Set(needs.map(row => row.id));
  const other = ordered.filter(row => !dueIds.has(row.id));
  const week = ordered.filter(row => row.status === 'scheduled' && row.dueOn >= today && row.dueOn <= through);
  return {
    needs, other, through,
    inMinor: week.filter(row => row.kind === 'income').reduce((total, row) => total + Math.abs(row.amountMinor), 0),
    outMinor: week.filter(row => row.kind !== 'income').reduce((total, row) => total + Math.abs(row.amountMinor), 0),
  };
}

export function envelopeTiming(period: string, today: string) {
  let fromOn: string, toOn: string;
  if (period === 'week') {
    fromOn = addDays(today, -((weekday(today) + 6) % 7));
    toOn = addDays(fromOn, 6);
  } else if (period === 'year') {
    fromOn = `${today.slice(0, 4)}-01-01`;
    toOn = `${today.slice(0, 4)}-12-31`;
  } else {
    const month = period === 'month' ? today.slice(0, 7) : period;
    const [year, monthNumber] = month.split('-').map(Number);
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return null;
    const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    fromOn = `${month}-01`;
    toOn = `${month}-${days}`;
  }
  const duration = dayNumber(toOn) - dayNumber(fromOn) + 1;
  const elapsed = Math.max(0, Math.min(duration, dayNumber(today) - dayNumber(fromOn) + 1));
  return { fromOn, toOn, pace: elapsed / duration, daysLeft: duration - elapsed };
}
