import { addBusinessDays, addDays, dayNumber, seedFor, weekday } from '../../../supabase/functions/_shared/money/stats';
import type { MoneySnapshot, Obligation, RecurringSeries } from '../../data/money/contract';
import { moneyId } from '../../data/money/persona';

export type PendingBill = { id: string; version: number; status: 'paid' | 'skipped' };

function occurrenceId(seriesId: string, dueOn: string) {
  // Version 8 identifies a generated occurrence. The demo command supports the
  // same UUID envelope as live but cannot store the seriesId on a commitment.
  const [, middle, version, variant, tail] = seriesId.split('-');
  const seriesHash = seedFor('bill occurrence', seriesId);
  const dateKey = (seriesHash ^ dayNumber(dueOn)) >>> 0;
  const first = dateKey.toString(16).padStart(8, '0');
  return `${first}-${middle}-8${version.slice(1)}-${variant}-${tail}`;
}

function displayBill(row: Obligation, pending?: PendingBill): Obligation {
  if (!pending || row.id !== pending.id || row.status !== 'scheduled') return row;
  const onCreatedVersion = pending.version === 0 && row.version === 1;
  return row.version === pending.version || onCreatedVersion ? { ...row, status: pending.status } : row;
}

export function groupBillCommitments(rows: readonly Obligation[], today: string, series: readonly RecurringSeries[] = [],
  mode: MoneySnapshot['mode'] = 'live', pending?: PendingBill) {
  const through = addDays(today, 7);
  // Use the recorded recurrence and the same explicit-occurrence dedup as
  // forecast_events. A paid or skipped occurrence also replaces its series date.
  const occurrences = series.filter(row => row.status === 'active').flatMap(row => {
    const start = new Date(`${row.nextOn}T00:00:00Z`);
    const current = new Date(`${today}T00:00:00Z`);
    const first = Math.max(0, row.cadence === 'weekly' ? Math.floor((dayNumber(today) - dayNumber(row.nextOn)) / 7) :
      row.cadence === 'monthly' ? (current.getUTCFullYear() - start.getUTCFullYear()) * 12 + current.getUTCMonth() - start.getUTCMonth() :
        current.getUTCFullYear() - start.getUTCFullYear());
    return Array.from({ length: 3 }, (_, offset) => {
      const cycle = first + offset;
      if (row.cadence === 'weekly') return addDays(row.nextOn, 7 * cycle);
      const month = start.getUTCMonth() + (row.cadence === 'monthly' ? cycle : cycle * 12);
      const last = new Date(Date.UTC(start.getUTCFullYear(), month + 1, 0)).getUTCDate();
      const anchor = (row as RecurringSeries & {timingModel?: {anchor?: {kind?: string; day?: number}}}).timingModel?.anchor;
      const monthEnd = new Date(Date.UTC(start.getUTCFullYear(), month, last)).toISOString().slice(0, 10);
      if (cycle > 0 && row.cadence === 'monthly' && anchor?.kind === 'last_working_day') return addBusinessDays(addDays(monthEnd, 1), -1);
      const day = cycle > 0 && row.cadence === 'monthly' && anchor?.kind === 'day_of_month' && Number.isInteger(anchor.day) && anchor.day! >= 1 && anchor.day! <= 31 ? anchor.day! : start.getUTCDate();
      return new Date(Date.UTC(start.getUTCFullYear(), month, Math.min(day, last))).toISOString().slice(0, 10);
    }).filter(on => on >= today && on <= through).flatMap((dueOn): Obligation[] => {
      const id = occurrenceId(row.id, dueOn);
      const covered = rows.some(explicit => explicit.dueOn === dueOn && (explicit.seriesId === row.id ||
        // Demo uses a generated ID for recorded occurrences and a legacy seed
        // ID for its original salary. Live only matches the explicit series link.
        mode === 'demo' && (explicit.id === id || explicit.id === moneyId(305) && row.id === moneyId(310))));
      return covered ? [] : [{ id, version: 0, label: row.label, dueOn, amountMinor: row.amountMinor,
        accountId: row.accountId, kind: row.kind === 'income' ? 'income' : 'bill', seriesId: row.id,
        autopay: false, status: 'scheduled', grade: 'estimated' }];
    });
  });
  const ordered = [...rows, ...occurrences].map(row => displayBill(row, pending)).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const needs = ordered.filter(row => row.status === 'scheduled' && row.kind !== 'income' && !row.autopay && row.dueOn <= through);
  const dueIds = new Set(needs.map(row => row.id));
  const other = ordered.filter(row => !dueIds.has(row.id) && (row.version > 0 || row.status !== 'scheduled'));
  const upcoming = ordered.filter(row => row.status === 'scheduled' && row.dueOn >= today && row.dueOn <= through);
  return {
    needs, other, through,
    inMinor: upcoming.filter(row => row.kind === 'income').reduce((total, row) => total + Math.abs(row.amountMinor), 0),
    outMinor: upcoming.filter(row => row.kind !== 'income').reduce((total, row) => total + Math.abs(row.amountMinor), 0),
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
