import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {Link, MemoryRouter, Route, Routes} from 'react-router';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {setMoneyApiForTests} from '../../../src/data/money';
import {createDemoMoneyApi, entriesPage} from '../../../src/data/money/demo';
import {buildMoneyPersona, MONEY_PERSONA_AS_OF, moneyId} from '../../../src/data/money/persona';
import type {Entry, MoneyApi} from '../../../src/data/money/contract';
import {SnackbarProvider} from '../../../src/ui/v8';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {entrySearchFilters, type MoneyEntryParser} from '../../../src/features/money/entrySearchAdapter';
import {entryRange, groupLedgerDays, initialLedgerScope, ledgerEntries, readLedgerWindow} from '../../../src/features/money/entryLedgerModel';
import {reviewUndoMs} from '../../../src/features/money/reviewQueueModel';
import {V8Entries} from '../../../src/features/money/V8Entries';

afterEach(() => {
  setMoneyApiForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OS-L54 local Entries search', () => {
  it('matches text the same way as the existing Entries filter when OS-L44 is absent', () => {
    const snapshot = buildMoneyPersona();
    const scope = initialLedgerScope(snapshot, '');
    const filters = entrySearchFilters(' chai  ', snapshot, null);
    expect(filters).toEqual({text: 'chai'});
    expect(ledgerEntries(snapshot.entries, scope, filters, snapshot.mode)).toEqual(entriesPage(snapshot.entries, {...scope, text: 'chai'}).items);
    expect(entrySearchFilters('food in November', snapshot, null)).toEqual({text: 'food in November'});
    expect(entrySearchFilters('', snapshot, null)).toEqual({});
  });

  it('applies the shared parser’s category, dates and amount constraint through the same local ledger filters', () => {
    const snapshot = buildMoneyPersona();
    const scope = initialLedgerScope(snapshot, '');
    const november = {fromOn: '2026-11-01', toOn: '2026-11-28'};
    const lastWeek = {fromOn: '2026-11-16', toOn: '2026-11-22'};
    const parser = vi.fn<MoneyEntryParser>(query => {
      if (query === 'spent on food in November') return {kind: 'activity', flow: 'expense', period: november,
        filter: {kind: 'category-or-payee', text: 'food'}};
      if (query === 'spent last week') return {kind: 'activity', flow: 'expense', period: lastWeek};
      if (query === 'spent on chai') return {kind: 'activity', flow: 'expense', period: november,
        filter: {kind: 'category-or-payee', text: 'chai'}};
      return null;
    });
    const food = ledgerEntries(snapshot.entries, scope, entrySearchFilters('food in November', snapshot, parser), snapshot.mode);
    expect(food.map(row => row.merchantText)).toEqual(['Groceries']);
    expect(food).toEqual(entriesPage(snapshot.entries, {...november, categoryId: moneyId(100)}).items);

    const threshold = entrySearchFilters('over 500 last week', snapshot, parser);
    expect(threshold).toEqual({...lastWeek, minMinor: 50_001});
    const rows = ledgerEntries(snapshot.entries, scope, threshold, snapshot.mode);
    const candidates = entriesPage(snapshot.entries, lastWeek).items;
    expect(rows).toEqual(candidates.filter(row => Math.abs(row.amountMinor) > 50_000));
    expect(rows.map(row => row.merchantText)).toEqual(['Notebooks']);
    expect(entrySearchFilters('chai', snapshot, parser)).toEqual({text: 'chai'});
    expect(parser).toHaveBeenCalledWith('spent on food in November', '2026-11-28');
    expect(parser).toHaveBeenCalledWith('spent last week', '2026-11-28');
  });

  it('matches an explicit payee intent against merchants rather than ledger notes', () => {
    const snapshot = buildMoneyPersona();
    const scope = initialLedgerScope(snapshot, '');
    const matching = {...snapshot.entries.find(row => row.id === moneyId(24))!, merchantText: 'The Chai Shop'};
    const other = {...matching, id: moneyId(944), merchantText: 'Stationery', noteText: 'Chai reimbursement'};
    const period = {fromOn: '2026-11-01', toOn: '2026-11-28'};
    const parser: MoneyEntryParser = query => query === 'spent at chai this month' ? {kind: 'activity', flow: 'expense', period,
      filter: {kind: 'payee', text: 'chai'}} : null;
    const filters = entrySearchFilters('spent at chai this month', snapshot, parser);
    expect(ledgerEntries([matching, other], scope, filters, snapshot.mode)).toEqual([matching]);
  });

  it('accepts a Budget category and date range in navigation state', () => {
    const snapshot = buildMoneyPersona();
    const range = {fromOn: '2026-11-16', toOn: '2026-11-22'};
    const scope = initialLedgerScope(snapshot, '', {moneyEntryCategoryId: moneyId(106), moneyEntryRange: range});
    expect(scope).toMatchObject({...range, categoryId: moneyId(106)});
    expect(ledgerEntries(snapshot.entries, scope, {}, snapshot.mode).map(row => row.merchantText)).toEqual(['Notebooks']);
    expect(entryRange('2026-02-30', '2026-03-01')).toBeNull();
    expect(entryRange('2025-01-01', '2026-02-06')).toBeNull();
  });

  it('loads all ledger pages with the date window and a cursor', async () => {
    const snapshot = buildMoneyPersona();
    const rows = snapshot.entries.filter(row => row.kind === 'expense');
    const listEntries = vi.fn<MoneyApi['listEntries']>()
      .mockResolvedValueOnce({items: rows.slice(0, 2), total: 4, nextCursor: 'cursor-a', totals: {debitMinor: 1, creditMinor: 0}})
      .mockResolvedValueOnce({items: rows.slice(2), total: 4, nextCursor: null, totals: {debitMinor: 1, creditMinor: 0}});
    const range = {fromOn: '2026-11-01', toOn: '2026-11-30'};
    expect(await readLedgerWindow({...createDemoMoneyApi(), listEntries}, range, new AbortController().signal)).toEqual(rows);
    expect(listEntries.mock.calls).toEqual([[{...range, cursor: undefined, limit: 50}], [{...range, cursor: 'cursor-a', limit: 50}]]);
  });
});

it('OS-L54 computes daily spend and income from the full matching day without transfers', () => {
  const snapshot = buildMoneyPersona();
  const chai = snapshot.entries.find(row => row.id === moneyId(24))!;
  const rows = [chai, {...chai, id: moneyId(941), amountMinor: 20_500, kind: 'income' as const},
    {...chai, id: moneyId(942), amountMinor: -50_500, kind: 'transfer' as const},
    {...chai, id: moneyId(943), valueOn: '2026-11-27', amountMinor: -6_300}];
  const {days, totals} = groupLedgerDays(rows);
  expect(days).toMatchObject([
    {on: '2026-11-28', debitMinor: 12_000, creditMinor: 20_500, rows: rows.slice(0, 3)},
    {on: '2026-11-27', debitMinor: 6_300, creditMinor: 0, rows: rows.slice(3)},
  ]);
  expect(totals).toEqual({debitMinor: 18_300, creditMinor: 20_500});
});

it('counts reinstated spending on its posting date and keeps restored transfers out of the total', () => {
  const snapshot = buildMoneyPersona();
  const root = {...snapshot.entries.find(row => row.id === moneyId(24))!, status: 'reversed' as const,
    valueOn: '2025-01-15', originalDescription: 'Old canteen note'};
  const reversal = (target: Entry, id: number, status: Entry['status']): Entry => ({...target,
    id: moneyId(id), reversesEntryId: target.id, kind: 'reversal', status, amountMinor: -target.amountMinor,
    merchantText: '', noteText: '', valueOn: '2026-11-28'});
  const first = reversal(root, 950, 'reversed'), restored = reversal(first, 951, 'posted');
  const transfer = {...root, id: moneyId(952), kind: 'transfer' as const};
  const transferReverse = reversal(transfer, 953, 'reversed'), transferRestored = reversal(transferReverse, 954, 'posted');
  const deleted = {...root, id: moneyId(955), valueOn: '2026-11-28'};
  const rows = [{...root, referenceOnly: true as const}, first, restored, {...transfer, referenceOnly: true as const},
    transferReverse, transferRestored, deleted, reversal(deleted, 956, 'posted')];
  const scope = initialLedgerScope(snapshot, '');
  const visible = ledgerEntries(rows, scope, {}, 'live');
  expect(visible).toMatchObject([
    {id: transferRestored.id, kind: 'transfer', restoresEntryId: transfer.id},
    {id: restored.id, kind: 'expense', restoresEntryId: root.id, merchantText: 'Chai', valueOn: '2026-11-28'},
  ]);
  expect(groupLedgerDays(visible).totals).toEqual({debitMinor: 12_000, creditMinor: 0});
  expect(ledgerEntries(rows, scope, {kind: 'expense', text: 'canteen note'}, 'live').map(row => row.id)).toEqual([restored.id]);
  expect(ledgerEntries(rows, scope, {kind: 'reversal'}, 'live').map(row => row.id)).toContain(first.id);
});

it('OS-L54 Delete hides the row immediately, Undo restores it, and expiry records a ledger reversal', async () => {
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.useFakeTimers();
  vi.setSystemTime(new Date(MONEY_PERSONA_AS_OF));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = createDemoMoneyApi();
  const command = vi.spyOn(api, 'command');
  setMoneyApiForTests(api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient();
  const chai = () => Array.from(host.querySelectorAll('.money-dense-entry')).find(node => node.querySelector('.v8-list-title')?.textContent === 'Chai');
  const click = async (control: HTMLElement | null | undefined) => {
    expect(control).toBeTruthy();
    await act(async () => {
      control!.click();
      await vi.advanceTimersByTimeAsync(0);
    });
  };
  async function remove() {
    await click(chai()?.querySelector<HTMLButtonElement>('[aria-label="Entry actions"]'));
    const choice = Array.from(host.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')).find(button => button.textContent === 'Delete');
    await click(choice);
  }
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/money/spend']}>
      <SnackbarProvider><MoneyPrivacyProvider blur={false}>
        <Link to="/money/bills">Bills</Link><Link to="/money/spend">Entries</Link>
        <Routes><Route path="/money/spend" element={<V8Entries snapshot={buildMoneyPersona()}/>}/>
          <Route path="/money/bills" element={<p>Bills destination</p>}/></Routes>
      </MoneyPrivacyProvider></SnackbarProvider>
    </MemoryRouter></QueryClientProvider>));
    expect(chai()).toBeDefined();
    await remove();
    expect(chai()).toBeUndefined();
    expect(command).not.toHaveBeenCalled();
    await click(host.querySelector<HTMLAnchorElement>('a[href="/money/bills"]'));
    expect(host.textContent).toContain('Bills destination');
    await click(host.querySelector<HTMLAnchorElement>('a[href="/money/spend"]'));
    expect(host.querySelector('.money-dense-ledger')).toBeTruthy();
    expect(chai()).toBeUndefined();
    await click(Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Undo'));
    expect(chai()).toBeDefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(reviewUndoMs); });
    expect(command).not.toHaveBeenCalled();

    await remove();
    await act(async () => { await vi.advanceTimersByTimeAsync(reviewUndoMs); });
    const saved = await api.snapshot();
    expect(saved.entries.find(row => row.id === moneyId(24))?.status).toBe('reversed');
    expect(saved.entries.find(row => row.reversesEntryId === moneyId(24))?.amountMinor).toBe(12_000);
    expect(chai()).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    window.history.replaceState(null, '', previousUrl);
  }
});
