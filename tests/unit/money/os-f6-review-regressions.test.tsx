import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { setMoneyApiForTests } from '../../../src/data/money';
import { MONEY_PERSONA_AS_OF, moneyId } from '../../../src/data/money/persona';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { MoneyReviewQueue, ReviewDetails } from '../../../src/features/money/ReviewQueue';
import type { MoneyReviewItem } from '../../../src/data/money/review';
import { makeReviewChange, reviewImpact } from '../../../src/features/money/reviewQueueModel';
import { replaceReviewCategory, replacementClassification } from '../../../src/features/money/reviewClassification';
import { proposalEditorSeed, editedProposalCommands } from '../../../src/features/money/proposalEditor';
import { ProposalFields, readProposalValues } from '../../../src/features/money/ProposalFields';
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
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(amount, '325');
      amount.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await act(async () => button('Save').click());
    expect(host.textContent).toContain('Edited review saved on this device.');
    expect(commands).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.v8-snackbar button')!.focus());
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(host.querySelector('.v8-snackbar button')).toBeNull();
    const saved = await api.snapshot();
    expect(saved.reservations.find(row => row.id === moneyId(912))?.amountMinor).toBe(32500);
    expect(saved.proposals.find(row => row.id === proposalId)?.status).toBe('rejected');
    expect(commands.mock.calls.map(([command]) => [command.resource, command.operation])).toEqual([
      ['money_proposals', 'reject'], ['money_reservations', 'create'],
    ]);
  } finally { await act(async () => root.unmount()); client.clear(); host.remove(); }
});

it('edits complete reconciliation, payee merge and nested allocation proposals through guarded replacement proposals', () => {
  const snapshot = moneyScreenFixture(), client = new QueryClient();
  const cases = [
    {kind: 'reconcile_explain', patch: {reconciliationId: moneyId(810), items: [{label: 'Unrecorded fee', amountMinor: 1234}]}, field: 'items.0.amountMinor', edited: {items: [{label: 'Corrected fee', amountMinor: '20.34'}]}},
    {kind: 'merge_counterparty', patch: {intoId: moneyId(811), fromIds: [moneyId(812), moneyId(813)]}, field: 'intoId', edited: {intoId: moneyId(813), fromIds: [moneyId(812)]}},
    {kind: 'targets', patch: {targets: {equity: .6, debt: .4}, bands: {equity: [.5, .7]}, expectedVersion: 3}, field: 'targets.equity', edited: {targets: {equity: '65', debt: '35'}, bands: {equity: ['50', '70']}}},
    {kind: 'rule', patch: {label: 'Review spending', enabled: true, kind: 'cooldown', limitMinor: null, days: 3}, field: 'days', edited: {limitMinor: '', days: '5'}},
  ];
  for (const value of cases) {
    const proposal = {...snapshot.proposals[0], kind: value.kind, patch: value.patch};
    const seed = proposalEditorSeed(proposal)!;
    expect(seed).not.toBeNull();
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<QueryClientProvider client={client}><ProposalFields values={seed.values} template={seed.values} snapshot={snapshot} onChange={() => {}}/></QueryClientProvider>);
    expect(host.querySelector(`[name="${value.field}"]`)).not.toBeNull();
    const values = readProposalValues({...seed.values, ...value.edited}, seed.values);
    const commands = editedProposalCommands(proposal, values, 'live')!;
    expect(commands.map(command => [command.resource, command.operation])).toEqual([
      ['money_proposals', 'reject'], ['money_proposals', 'create'], ['money_proposals', 'approve'],
    ]);
    expect(commands[0].expectedVersion).toBe(proposal.version);
    expect(commands[1].patch.payload).toEqual({...proposal.patch, ...values});
    expect(commands[2].target.id).toBe(commands[1].target.id);
    expect(commands[2].expectedVersion).toBe(1);
    if (value.kind === 'targets') expect(values.targets).toEqual({equity: .65, debt: .35});
    if (value.kind === 'reconcile_explain') expect(values.items).toEqual([{label: 'Corrected fee', amountMinor: 2034}]);
  }
  client.clear();
});

it('preserves complete split metadata on merchant-only replacement and refuses an implicit destructive collapse', () => {
  const snapshot = moneyScreenFixture();
  const entry = {...snapshot.entries.find(row => row.kind === 'expense')!, classificationId: moneyId(820), classificationVersion: 4, amountMinor: -12000};
  const original = {id: entry.classificationId, version: 4, splits: [
    {categoryId: entry.categoryId, amountBaseMinor: 7000, noteText: 'First note', tags: ['morning']},
    {categoryId: snapshot.categories[1].id, amountBaseMinor: 5000, noteText: 'Second note', tags: ['friends']},
  ]};
  expect(replacementClassification(original, entry, {amountMinor: -12000, categoryId: entry.categoryId})).toEqual(original.splits);
  const edited = replacementClassification(original, entry, {amountMinor: -12000, categoryId: entry.categoryId, noteText: 'Edited first note'});
  expect(edited).toEqual([{...original.splits[0], noteText: 'Edited first note'}, original.splits[1]]);
  expect(() => replacementClassification(original, entry, {amountMinor: -20000, categoryId: entry.categoryId})).toThrow(/Use Split/);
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
  expect(groupBillCommitments(snapshot.obligations, '2026-11-28', snapshot.series, 'demo').inMinor).toBe(6200000);
  expect(groupBillCommitments(snapshot.obligations, '2026-11-28', snapshot.series, 'live').inMinor).toBe(12400000);
  const anchored = {...income, nextOn: '2026-12-31', timingModel: {anchor: {kind: 'last_working_day'}}};
  expect(groupBillCommitments([], '2027-01-22', [anchored]).inMinor).toBe(income.amountMinor);
});

it('shows the proposed category, recurrence and both duplicate candidates before approval, with masked monetary evidence', () => {
  const snapshot = moneyScreenFixture();
  const [first, second] = snapshot.entries.filter(row => row.kind === 'expense');
  const category = snapshot.categories.find(row => row.label === 'Food & groceries')!;
  const suggestion: MoneyReviewItem = {id: moneyId(750), version: 1, refId: first.id, kind: 'category_uncertain', status: 'open',
    label: 'Review category suggestion', detail: 'Review the suggested change.', priority: 1, dueOn: null, watermark: snapshot.watermark,
    meta: {categoryId: category.id}};
  const render = (row: MoneyReviewItem, hidden = false) => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<MemoryRouter><MoneyPrivacyProvider blur={hidden}>
      <ReviewDetails item={{type: 'suggestion', row}} snapshot={snapshot}/>
    </MoneyPrivacyProvider></MemoryRouter>);
    return host;
  };
  expect(render(suggestion).textContent).toContain('Proposed category: Food & groceries');
  const recurrence = {...suggestion, kind: 'series_confirm' as const, meta: {series: {label: 'Broadband', kind: 'expense',
    amountMinor: 67890, cadence: 'monthly', nextOn: '2026-12-02'}, previousMinor: 45000, newMinor: 67890}};
  const proof = render(recurrence);
  expect(proof.textContent).toContain('Broadband');
  expect(proof.textContent).toContain('₹678.90');
  expect(proof.textContent).toContain('monthly');
  expect(proof.textContent).toContain('Wed 2 Dec');
  expect(proof.textContent).toContain('₹450');
  const hidden = render(recurrence, true);
  expect(hidden.textContent).not.toMatch(/678|450/);
  expect(hidden.textContent).toContain('Amount hidden');
  const duplicate = render({...suggestion, kind: 'duplicate_suspect', meta: {entryIds: [first.id, second.id]}});
  expect([...duplicate.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual([
    `/money/spend/e/${first.id}`, `/money/spend/e/${second.id}`,
  ]);
});
