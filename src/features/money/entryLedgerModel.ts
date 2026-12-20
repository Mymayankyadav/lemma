import type {Entry, MoneyApi, MoneySnapshot} from '../../data/money/contract';
import {getMoneyOwnerSession} from '../../data/money/session';
import {civilDate, makeMoneyCommand, merchantLookupName} from '../../data/money/value';
import {authGeneration} from '../../data/authBoundary';
import {shiftMoneyDay} from './forms';
import {moneyViewDate} from './format';
import type {EntrySearchFilters, EntrySource} from './entrySearchAdapter';

export type EntryRange = {fromOn: string; toOn: string};
export type LedgerScope = EntryRange & Omit<EntrySearchFilters, 'minMinor' | 'maxMinor' | 'text' | 'payeeText'> & {periodSelected?: boolean};
export type LedgerEntry = Entry & {originalDescription?: string; referenceOnly?: true; restoresEntryId?: string};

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

async function readOriginalDescriptions(session: Awaited<ReturnType<typeof getMoneyOwnerSession>>, ids: string[], signal: AbortSignal) {
  const {data, error} = await session.client.from('money_entries').select('id,description_text')
    .eq('user_id', session.owner).in('id', ids).abortSignal(signal);
  signal.throwIfAborted();
  session.assertCurrent();
  if (error) throw new Error('Could not load the original entry descriptions.');
  const descriptions = new Map<string, string>();
  for (const row of data ?? []) {
    if (typeof row.description_text === 'string') descriptions.set(row.id, row.description_text);
  }
  return descriptions;
}

function reversalOrigin(row: LedgerEntry, rows: ReadonlyMap<string, LedgerEntry>) {
  const seen = new Set([row.id]);
  let current = row;
  let depth = 0;
  while (current.kind === 'reversal') {
    const id = current.reversesEntryId;
    if (!id || seen.has(id)) return {depth};
    const previous = rows.get(id);
    if (!previous) return {depth, missing: id};
    seen.add(id);
    current = previous;
    depth++;
  }
  return {depth, original: current};
}

/** Load a date window and its search data independently of the search field. */
export async function readLedgerWindow(api: MoneyApi, range: EntryRange, signal: AbortSignal): Promise<LedgerEntry[]> {
  const generation = authGeneration();
  signal.throwIfAborted();
  const session = api.mode === 'live' ? await getMoneyOwnerSession() : null;
  const rows = new Map<string, LedgerEntry>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
    session?.assertCurrent();
    const page = await api.listEntries({...range, cursor, limit: 50});
    signal.throwIfAborted();
    session?.assertCurrent();
    // A classification can replace the original description in the display projection.
    const classifiedIds = page.items.filter(row => row.classificationId).map(row => row.id);
    const descriptions = session && classifiedIds.length ? await readOriginalDescriptions(session, classifiedIds, signal) : null;
    for (const row of page.items) {
      const originalDescription = descriptions?.get(row.id);
      rows.set(row.id, originalDescription === undefined ? row : {...row, originalDescription});
    }
    cursor = page.nextCursor ?? undefined;
    if (cursor && cursors.has(cursor)) throw new Error('The ledger returned a repeated page.');
    if (cursor) cursors.add(cursor);
  } while (cursor);
  if (session) {
    const unavailable = new Set<string>();
    for (const row of [...rows.values()]) {
      if (row.kind !== 'reversal' || row.status !== 'posted') continue;
      // A reversal can be recorded long after its original movement. Load
      // linked rows for context without adding them to the selected window.
      let missing = reversalOrigin(row, rows).missing;
      while (missing && !unavailable.has(missing)) {
        signal.throwIfAborted();
        session.assertCurrent();
        const previous = await api.getEntry(missing);
        signal.throwIfAborted();
        session.assertCurrent();
        if (previous?.id !== missing) { unavailable.add(missing); break; }
        const originalDescription = previous.kind !== 'reversal' && previous.classificationId
          ? (await readOriginalDescriptions(session, [missing], signal)).get(missing) : undefined;
        rows.set(missing, {...previous, originalDescription, referenceOnly: true});
        missing = reversalOrigin(row, rows).missing;
      }
    }
  }
  signal.throwIfAborted();
  if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
  return [...rows.values()];
}

/** These are the source labels available in the ledger projection, not inferred providers. */
export function entrySource(row: Entry): EntrySource {
  return row.importBatchId ? 'statement' : row.grade === 'alert' ? 'alert' : row.grade === 'reported' ? 'reported' : 'ledger';
}

export function matchesEntry(row: LedgerEntry, filters: EntrySearchFilters, mode: MoneySnapshot['mode']) {
  const amount = Math.abs(row.amountMinor);
  const merchant = row.merchantText.trim().toLocaleLowerCase('en-IN');
  const text = filters.text?.toLocaleLowerCase('en-IN');
  const textMatches = !text || `${row.merchantText} ${row.noteText}`.toLocaleLowerCase('en-IN').includes(text)
    || (row.originalDescription !== undefined && `${row.originalDescription} ${row.merchantText}`.toLocaleLowerCase('en-IN').includes(text));
  return (!filters.fromOn || row.valueOn >= filters.fromOn)
    && (!filters.toOn || row.valueOn <= filters.toOn)
    && (!filters.accountId || row.accountId === filters.accountId || mode === 'live' && row.postings.some(posting => posting.accountId === filters.accountId))
    && (!filters.categoryId || row.categoryId === filters.categoryId || mode === 'live' && row.splits.some(split => split.categoryId === filters.categoryId))
    && (!filters.kind || row.kind === filters.kind)
    && (!filters.grade || row.grade === filters.grade)
    && (!filters.source || entrySource(row) === filters.source)
    && (!filters.merchantName || merchant === filters.merchantName.toLocaleLowerCase('en-IN'))
    && (!filters.payeeText || merchant.replace(/\s+/g, ' ').includes(filters.payeeText))
    && textMatches
    && (filters.minMinor === undefined || amount >= filters.minMinor)
    && (filters.maxMinor === undefined || amount <= filters.maxMinor);
}

export function ledgerEntries(rows: readonly LedgerEntry[], scope: LedgerScope, parsed: EntrySearchFilters, mode: MoneySnapshot['mode'], removed?: ReadonlySet<string>) {
  const {fromOn, toOn, periodSelected, ...manual} = scope;
  const date = periodSelected ? {fromOn, toOn} : {fromOn: parsed.fromOn ?? fromOn, toOn: parsed.toOn ?? toOn};
  // A reversal stays available through the existing Reversal filter and the entry's audit detail.
  const showReversals = scope.kind === 'reversal' || parsed.kind === 'reversal';
  const byId = new Map(rows.map(row => [row.id, row]));
  return rows.flatMap(row => {
    if (row.referenceOnly || row.kind === 'opening' || removed?.has(row.id)) return [];
    let display = row;
    if (!showReversals) {
      if (row.status === 'reversed') return [];
      if (row.kind === 'reversal') {
        const {original, depth} = reversalOrigin(row, byId);
        if (row.status !== 'posted' || !original || depth % 2 !== 0) return [];
        // Even-length chains put the original movement back on the ledger on
        // the new posting date. Keep its own ID for the immutable audit trail.
        display = {...row, kind: original.kind, merchantText: original.merchantText, noteText: original.noteText,
          originalDescription: original.originalDescription, restoresEntryId: original.id};
      }
    }
    return matchesEntry(display, {...manual, ...date}, mode) && matchesEntry(display, parsed, mode) ? [display] : [];
  }).sort((first, second) => second.valueOn.localeCompare(first.valueOn) || second.id.localeCompare(first.id));
}

type LedgerTotals = {debitMinor: number; creditMinor: number};

function addMovement(total: LedgerTotals, row: Entry) {
  if (row.kind === 'transfer' || row.kind === 'opening') return;
  total.debitMinor += Math.max(0, -row.amountMinor);
  total.creditMinor += Math.max(0, row.amountMinor);
}

export function groupLedgerDays<Row extends Entry>(rows: readonly Row[]) {
  const totals: LedgerTotals = {debitMinor: 0, creditMinor: 0};
  const days = new Map<string, LedgerTotals & {on: string; rows: Row[]}>();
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
