import type {Entry, MoneyApi, MoneySnapshot} from '../../data/money/contract';
import {civilDate, makeMoneyCommand, merchantLookupName} from '../../data/money/value';
import {authGeneration} from '../../data/authBoundary';
import {shiftMoneyDay} from './forms';
import {moneyViewDate} from './format';
import type {EntrySearchFilters} from './entrySearchAdapter';

export type EntryRange = {fromOn: string; toOn: string};
export type LedgerScope = EntryRange & Omit<EntrySearchFilters, 'minMinor' | 'maxMinor' | 'text'> & {periodSelected?: boolean};

export function monthRange(on: string): EntryRange {
  const fromOn = `${on.slice(0, 7)}-01`;
  const last = new Date(`${fromOn}T12:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return {fromOn, toOn: last.toISOString().slice(0, 10)};
}

export function entryRange(from: unknown, to: unknown): EntryRange | null {
  if (typeof from !== 'string' || typeof to !== 'string') return null;
  try {
    const fromOn = civilDate(from), toOn = civilDate(to);
    return fromOn <= toOn && Date.parse(toOn) - Date.parse(fromOn) <= 399 * 86_400_000 ? {fromOn, toOn} : null;
  } catch {
    return null;
  }
}

type EntryLocationState = {moneyEntryCategoryId?: unknown; moneyEntryOn?: unknown; moneyEntryRange?: Partial<EntryRange>};

export function initialLedgerScope(snapshot: MoneySnapshot, search: string, state?: EntryLocationState | null): LedgerScope {
  const today = moneyViewDate(snapshot);
  const currentMonth = {fromOn: monthRange(today).fromOn, toOn: today};
  const merchant = new URLSearchParams(search).get('merchant');
  const entry = snapshot.entries.find(row => row.id === merchant);
  const merchantName = merchantLookupName(entry?.merchantText) ?? undefined;
  const categoryId = snapshot.categories.find(row => row.id === state?.moneyEntryCategoryId)?.id;
  const range = state?.moneyEntryRange && entryRange(state.moneyEntryRange.fromOn, state.moneyEntryRange.toOn);
  if (range) return {...range, categoryId, merchantName, periodSelected: true};
  const on = entry?.valueOn ?? state?.moneyEntryOn;
  const saved = entryRange(on, on)?.fromOn;
  const date = saved && (saved.slice(0, 7) !== today.slice(0, 7) || saved > today) ? monthRange(saved) : currentMonth;
  return {...date, categoryId, merchantName, periodSelected: date !== currentMonth};
}

export function ledgerWindow(today: string, scope: EntryRange): EntryRange {
  const recent = {fromOn: shiftMoneyDay(today, -399), toOn: today};
  return scope.fromOn >= recent.fromOn && scope.toOn <= recent.toOn ? recent : {fromOn: scope.fromOn, toOn: scope.toOn};
}

/** This read is independent of the search field. Only a date range and cursor reach Money's existing API. */
export async function readLedgerWindow(api: MoneyApi, range: EntryRange, signal: AbortSignal): Promise<Entry[]> {
  const generation = authGeneration();
  const rows = new Map<string, Entry>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
    const page = await api.listEntries({...range, cursor, limit: 50});
    for (const row of page.items) rows.set(row.id, row);
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error('The ledger returned a repeated page.');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  signal.throwIfAborted();
  if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
  return [...rows.values()];
}

export function matchesEntry(row: Entry, filters: EntrySearchFilters, mode: MoneySnapshot['mode']) {
  const amount = Math.abs(row.amountMinor);
  const merchant = row.merchantText.trim().toLocaleLowerCase('en-IN');
  const contents = `${row.merchantText} ${row.noteText}`.toLocaleLowerCase('en-IN');
  return (!filters.fromOn || row.valueOn >= filters.fromOn)
    && (!filters.toOn || row.valueOn <= filters.toOn)
    && (!filters.accountId || row.accountId === filters.accountId || mode === 'live' && row.postings.some(posting => posting.accountId === filters.accountId))
    && (!filters.categoryId || row.categoryId === filters.categoryId || mode === 'live' && row.splits.some(split => split.categoryId === filters.categoryId))
    && (!filters.kind || row.kind === filters.kind)
    && (!filters.grade || row.grade === filters.grade)
    && (!filters.merchantName || merchant === filters.merchantName.toLocaleLowerCase('en-IN'))
    && (!filters.text || contents.includes(filters.text.toLocaleLowerCase('en-IN')))
    && (filters.minMinor === undefined || amount >= filters.minMinor)
    && (filters.maxMinor === undefined || amount <= filters.maxMinor);
}

export function ledgerEntries(rows: readonly Entry[], scope: LedgerScope, parsed: EntrySearchFilters, mode: MoneySnapshot['mode'], removed?: ReadonlySet<string>) {
  const {fromOn, toOn, periodSelected, ...manual} = scope;
  const date = periodSelected ? {fromOn, toOn} : {fromOn: parsed.fromOn ?? fromOn, toOn: parsed.toOn ?? toOn};
  // A reversal stays available through the existing Reversal filter and the entry's audit detail.
  const showReversals = scope.kind === 'reversal' || parsed.kind === 'reversal';
  return rows.filter(row => row.kind !== 'opening' && !removed?.has(row.id)
    && (showReversals || row.kind !== 'reversal' && row.status !== 'reversed')
    && matchesEntry(row, {...manual, ...date}, mode) && matchesEntry(row, parsed, mode))
    .sort((first, second) => second.valueOn.localeCompare(first.valueOn) || second.id.localeCompare(first.id));
}

type LedgerTotals = {debitMinor: number; creditMinor: number};

function addMovement(total: LedgerTotals, row: Entry) {
  if (row.kind === 'transfer' || row.kind === 'opening') return;
  total.debitMinor += Math.max(0, -row.amountMinor);
  total.creditMinor += Math.max(0, row.amountMinor);
}

export function groupLedgerDays(rows: readonly Entry[]) {
  const totals: LedgerTotals = {debitMinor: 0, creditMinor: 0};
  const days = new Map<string, LedgerTotals & {on: string; rows: Entry[]}>();
  for (const row of rows) {
    let day = days.get(row.valueOn);
    if (!day) {
      day = {on: row.valueOn, rows: [], debitMinor: 0, creditMinor: 0};
      days.set(row.valueOn, day);
    }
    day.rows.push(row);
    addMovement(day, row);
    addMovement(totals, row);
  }
  return {days: [...days.values()], totals};
}

export function deleteEntryCommand(row: Entry) {
  return makeMoneyCommand('money_entries', 'reverse', {reasonText: 'Deleted from Entries'}, row.id, row.version);
}
