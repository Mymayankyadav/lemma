import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { setMoneyApiForTests } from '../../../src/data/money';
import { MONEY_PERSONA_AS_OF, moneyId } from '../../../src/data/money/persona';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { MoneyReviewQueue } from '../../../src/features/money/ReviewQueue';
import { makeReviewChange, reviewImpact } from '../../../src/features/money/reviewQueueModel';
import { replaceReviewCategory } from '../../../src/features/money/reviewClassification';
import { groupBillCommitments } from '../../../src/features/money/commitmentsPresentation';
import { SnackbarProvider } from '../../../src/ui/v8';
import { moneyScreenFixture, proposalId } from '../../fixtures/os-f6-money';

const previous = window.location.href;
beforeEach(() => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date(MONEY_PERSONA_AS_OF));
});
afterEach(() => { setMoneyApiForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); window.history.replaceState(null, '', previous); });

it('keeps complete approval evidence visible for live-shaped proposals with no effects, and masks it when hidden', async () => {
  const snapshot = moneyScreenFixture();
  snapshot.proposals[0].patch = { label: 'Weekly groceries cap', kind: 'purchase_cap', limitMinor: 67890, categoryId: snapshot.categories[0].id, effect: 'block' };
  snapshot.proposals[0].kind = 'rule';
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  const render = (hidden: boolean) => act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
    <MoneyPrivacyProvider blur={hidden}><MoneyReviewQueue snapshot={snapshot} initialId={proposalId}/></MoneyPrivacyProvider>
  </SnackbarProvider></MemoryRouter></QueryClientProvider>));
  try {
    await render(false);
    expect(host.querySelector('.money-review-change')?.textContent).toContain('67890');
    expect(host.querySelector('.money-review-change')?.textContent).toContain(snapshot.categories[0].id);
    expect(host.querySelector('.money-review-change')?.textContent).toContain('block');
    await render(true);
    expect(host.querySelector('.money-review-change')).toBeNull();
    expect(host.textContent).not.toContain('67890');
  } finally { await act(async () => root.unmount()); client.clear(); host.remove(); }
});

it('opens a real editor for the ordinary reserve proposal and saves its edited amount through audited commands', async () => {
  const snapshot = moneyScreenFixture();
  const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({state: snapshot}), setItem: () => {} } });
  setMoneyApiForTests(api);
  const commands = vi.spyOn(api, 'command');
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), client = new QueryClient();
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider><MoneyPrivacyProvider blur={false}>
      <MoneyReviewQueue snapshot={snapshot} initialId={proposalId}/>
    </MoneyPrivacyProvider></SnackbarProvider></MemoryRouter></QueryClientProvider>));
    const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(row => row.textContent === label)!;
    await act(async () => button('Edit').click());
    const amount = host.querySelector<HTMLInputElement>('input[name="amountMinor"]')!;
    expect(amount).not.toBeNull();
    expect(amount.value).toBe('200');
    amount.value = '325';
    await act(async () => button('Save').click());
    expect(host.textContent).toContain('Edited change saved');
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    const saved = await api.snapshot();
    expect(saved.reservations.find(row => row.id === moneyId(912))?.amountMinor).toBe(32500);
    expect(saved.proposals.find(row => row.id === proposalId)?.status).toBe('rejected');
    expect(commands.mock.calls.map(([command]) => [command.resource, command.operation])).toEqual([
      ['money_reservations', 'create'], ['money_proposals', 'reject'],
    ]);
  } finally { await act(async () => root.unmount()); client.clear(); host.remove(); }
});

it('does not report an approval or create a second debit for a bank entry that is still pending', () => {
  const snapshot = moneyScreenFixture();
  const row = { ...snapshot.entries.find(entry => entry.kind === 'expense')!, status: 'draft' as const };
  expect(makeReviewChange({type: 'entry', row}, snapshot, 'approve')).toBeNull();
  expect(makeReviewChange({type: 'entry', row}, snapshot, 'approve', {categoryId: snapshot.categories[0].id})).toBeNull();
});

it('preserves every original split field when the selected review category changes', () => {
  const snapshot = moneyScreenFixture();
  const row = {...snapshot.entries[0], classificationId: moneyId(740), classificationVersion: 4};
  const original = [{categoryId: 'old', amountBaseMinor: 7000, noteText: 'First note', tags: ['first']},
    {categoryId: 'other', amountBaseMinor: 5000, noteText: 'Second note', tags: ['second']}];
  const completeSplits = replaceReviewCategory({id: row.classificationId, version: 4, splits: original}, row, snapshot.categories[0].id);
  const change = makeReviewChange({type: 'entry', row}, {...snapshot, mode: 'live'}, 'approve', {categoryId: snapshot.categories[0].id, completeSplits});
  expect(change?.command?.patch.splits).toEqual([{...original[0], categoryId: snapshot.categories[0].id}, original[1]]);
  expect(original[0].categoryId).toBe('old');
  expect(() => replaceReviewCategory({id: row.classificationId, version: 5, splits: original}, row, 'new')).toThrow(/changed/);
  expect(makeReviewChange({type: 'entry', row}, {...snapshot, mode: 'live'}, 'approve', {categoryId: snapshot.categories[0].id})).toBeNull();
});

it('deducts a reservation from the proposal impact instead of claiming unchanged spending room', () => {
  const snapshot = moneyScreenFixture();
  expect(reviewImpact(snapshot, {type: 'proposal', row: snapshot.proposals[0]})).toBe(snapshot.safeToSpend!.value! - 20000);
});

it('includes upcoming recurring payments and income once, including explicit paid or skipped occurrences', () => {
  const snapshot = moneyScreenFixture();
  const expense = {...snapshot.series[0], id: moneyId(741), kind: 'expense' as const, nextOn: '2026-11-29', amountMinor: 100000};
  const income = {...snapshot.series[0], id: moneyId(742), nextOn: '2026-11-30', amountMinor: 300000};
  expect(groupBillCommitments([], '2026-11-28', [expense, income])).toMatchObject({inMinor: 300000, outMinor: 100000});
  const explicit = {...snapshot.obligations[0], seriesId: expense.id, dueOn: expense.nextOn, amountMinor: 105000, kind: 'bill' as const};
  expect(groupBillCommitments([explicit], '2026-11-28', [expense, income])).toMatchObject({inMinor: 300000, outMinor: 105000});
  expect(groupBillCommitments([{...explicit, status: 'paid'}], '2026-11-28', [expense, income]).outMinor).toBe(0);
  expect(groupBillCommitments([{...explicit, status: 'skipped'}], '2026-11-28', [expense, income]).outMinor).toBe(0);
});
