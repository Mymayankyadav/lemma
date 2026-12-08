import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { authOwner } from '../../../src/data/authBoundary';
import { setMoneyApiForTests } from '../../../src/data/money';
import type { MoneyCommand, MoneyProposal, MoneySnapshot } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import type { MoneyReviewItem } from '../../../src/data/money/review';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { MoneyReviewQueue } from '../../../src/features/money/ReviewQueue';
import { makeReviewChange, mergeReviewQueue, reviewImpact, reviewImpactNote, reviewKey, reviewUndoMs, runReviewChange } from '../../../src/features/money/reviewQueueModel';
import { SnackbarProvider } from '../../../src/ui/v8';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function pendingProposal(snapshot: MoneySnapshot, patch: Record<string, unknown> = {}): MoneyProposal {
  return { id: moneyId(5001), version: 1, title: 'Pencil supplies', kind: 'supply_item', status: 'pending', reason: 'Costs ₹678.90',
    createdAt: snapshot.asOf, expiresAt: new Date(Date.now() + 60_000).toISOString(), snapshotHash: snapshot.watermark, patch, effects: ['Set aside ₹678.90'] };
}

function uncategorisedEntry(snapshot: MoneySnapshot) {
  const entry = snapshot.entries.find(row => row.kind === 'expense')!;
  entry.categoryId = null;
  return entry;
}

it('merges every queue source once and replaces duplicate versions and uncategorised fallbacks', () => {
  const snapshot = buildMoneyPersona();
  const entry = uncategorisedEntry(snapshot);
  const [, manual, draft, categorisedByProposal] = snapshot.entries.filter(row => row.kind === 'expense');
  manual.categoryId = null;
  draft.status = 'draft';
  categorisedByProposal.categoryId = null;
  Object.assign(categorisedByProposal, { entryNo: 26 });
  const proposal = { ...pendingProposal(snapshot, { items: [{ entryNo: 26, categoryKey: 'food' }] }), kind: 'categorise' };
  snapshot.proposals = [proposal, { ...proposal, version: 2 }, { ...proposal, id: moneyId(5002), status: 'accepted' }];
  snapshot.investPlans = [{ id: moneyId(5003), version: 1, watermark: snapshot.watermark, kind: 'rebalance', status: 'proposed', legs: [], createdAt: snapshot.asOf }];
  snapshot.wishlist = [{ id: moneyId(5004), version: 1, title: 'Notebook', status: 'waiting', amountMinor: 100_000, addedOn: '2026-11-20', checkOn: '2026-11-28' }];
  const suggestion: MoneyReviewItem = { id: moneyId(5005), version: 1, refId: entry.id, kind: 'category_uncertain', label: 'Bookshop', detail: '', priority: 1,
    dueOn: null, status: 'open', meta: {}, watermark: snapshot.watermark };
  const otherSuggestion = { ...suggestion, id: moneyId(5006), kind: 'duplicate_suspect' as const, refId: manual.id };
  const queue = mergeReviewQueue(snapshot, [suggestion, { ...suggestion, version: 2 }, otherSuggestion], true);
  expect(queue.map(reviewKey)).toEqual([
    `proposal:${proposal.id}`, `investment:${moneyId(5003)}`, `suggestion:${suggestion.id}`, `suggestion:${otherSuggestion.id}`,
    `entry:${manual.id}`, `entry:${draft.id}`, `wishlist:${moneyId(5004)}`,
  ]);
  expect(queue[0].row.version).toBe(2);
  expect(queue[2].row.version).toBe(2);
  expect(mergeReviewQueue(snapshot, [suggestion], false).some(item => item.type === 'investment')).toBe(false);
  const collision = {...suggestion, refId: categorisedByProposal.id, meta: {categoryId: snapshot.categories[0].id}};
  const merged = mergeReviewQueue(snapshot, [collision], false);
  expect(merged.filter(item => item.type === 'proposal')).toHaveLength(1);
  expect(merged.some(item => item.type === 'suggestion' && item.row.refId === categorisedByProposal.id)).toBe(false);
  snapshot.proposals = snapshot.proposals.map(row => ({...row, status: 'rejected'}));
  expect(mergeReviewQueue(snapshot, [collision], false).some(item => item.type === 'suggestion' && item.row.refId === categorisedByProposal.id)).toBe(true);
});

it.each(['older watermark', 'expired'] as const)('keeps category review available when a pending proposal is stale (%s)', reason => {
  const snapshot = buildMoneyPersona();
  snapshot.mode = 'live';
  const entry = Object.assign(uncategorisedEntry(snapshot), { entryNo: 26 });
  snapshot.entries = [entry];
  snapshot.wishlist = [];
  const olderProposal = { ...pendingProposal(snapshot, { items: [{ entryNo: 26, categoryKey: 'food' }] }), kind: 'categorise' };
  const proposal = { ...olderProposal, version: 2 };
  if (reason === 'older watermark') proposal.snapshotHash = 'older-snapshot';
  else proposal.expiresAt = new Date(Date.now() - 1).toISOString();
  snapshot.proposals = [olderProposal, proposal];
  const categoryId = snapshot.categories[0].id;
  const suggestion: MoneyReviewItem = { id: moneyId(5005), version: 1, refId: entry.id, kind: 'category_uncertain',
    label: 'Confirm category', detail: '', priority: 1, dueOn: null, status: 'open', meta: { categoryId }, watermark: snapshot.watermark };

  const [staleProposal, currentSuggestion] = mergeReviewQueue(snapshot, [suggestion], false);
  expect(staleProposal).toMatchObject({ type: 'proposal', row: { id: proposal.id, version: 2 } });
  expect(makeReviewChange(staleProposal, snapshot, 'approve')).toBeNull();
  expect(makeReviewChange(staleProposal, snapshot, 'reject')?.command?.operation).toBe('reject');
  expect(currentSuggestion).toMatchObject({ type: 'suggestion', row: { id: suggestion.id } });
  expect(makeReviewChange(currentSuggestion, snapshot, 'approve')?.command).toMatchObject({ operation: 'accept', patch: { categoryId } });
  expect(mergeReviewQueue(snapshot, [suggestion], false).map(reviewKey)).toEqual([
    `proposal:${proposal.id}`, `suggestion:${suggestion.id}`,
  ]);

  const staleSuggestion = { ...suggestion, version: 2, watermark: 'older-snapshot' };
  expect(mergeReviewQueue(snapshot, [suggestion, staleSuggestion], false).map(reviewKey)).toEqual([
    `proposal:${proposal.id}`, `suggestion:${staleSuggestion.id}`, `entry:${entry.id}`,
  ]);
});

it('keeps the uncategorised entry after rejecting its stale suggestion', async () => {
  const snapshot = { ...buildMoneyPersona(), mode: 'live' as const, proposals: [], wishlist: [] };
  const entry = { ...uncategorisedEntry(snapshot), merchantText: 'Entry awaiting a category' };
  snapshot.entries = [entry];
  const suggestion: MoneyReviewItem = { id: moneyId(5010), version: 1, refId: entry.id, kind: 'category_uncertain',
    label: 'Old category suggestion', detail: '', priority: 1, dueOn: null, status: 'open', meta: {}, watermark: 'older-snapshot' };
  let open = true;
  const command = vi.fn(async (request: MoneyCommand): Promise<MoneyReceipt> => {
    open = false;
    return { operationId: request.operationId, status: 'applied', changed: [{ resource: 'money_review_items', id: suggestion.id, version: 2 }],
      actionNo: null, conflict: null };
  });
  const url = window.location.href;
  window.history.replaceState(null, '', '/?demo=0');
  setMoneyApiForTests({ ...createDemoMoneyApi(), mode: 'live', command, reviewQueue: async () => open ? [suggestion] : [] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = new QueryClient();
  client.setQueryData(['money', authOwner(), 'review-deck'], [suggestion]);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
      <MoneyPrivacyProvider blur={false}><MoneyReviewQueue snapshot={snapshot} initialId={suggestion.id}/></MoneyPrivacyProvider>
    </SnackbarProvider></MemoryRouter></QueryClientProvider>));
    const reject = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Reject');
    expect(reject()).toBeDefined();
    expect(host.textContent).toContain(entry.merchantText);

    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await act(async () => reject()!.click());
    const remainedDuringUndo = host.textContent?.includes(entry.merchantText);
    await act(async () => vi.advanceTimersByTimeAsync(reviewUndoMs));
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ resource: 'money_review_items', operation: 'dismiss',
      expectedVersion: suggestion.version, target: { id: suggestion.id } }));
    expect(remainedDuringUndo).toBe(true);
    expect(host.textContent).toContain(entry.merchantText);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    setMoneyApiForTests();
    window.history.replaceState(null, '', url);
  }
});

it('reveals the current suggestion when the open proposal reaches its deadline', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const snapshot = { ...buildMoneyPersona(), mode: 'live' as const, wishlist: [] };
  const entry = Object.assign(uncategorisedEntry(snapshot), { entryNo: 26 });
  snapshot.entries = [entry];
  const proposal = { ...pendingProposal(snapshot, { items: [{ entryNo: 26, categoryKey: 'food' }] }),
    kind: 'categorise', expiresAt: new Date(Date.now() + 2_000).toISOString() };
  snapshot.proposals = [proposal];
  const suggestion: MoneyReviewItem = { id: moneyId(5011), version: 1, refId: entry.id, kind: 'category_uncertain',
    label: 'Current suggested category', detail: '', priority: 1, dueOn: null, status: 'open',
    meta: { categoryId: snapshot.categories[0].id }, watermark: snapshot.watermark };
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['money', authOwner(), 'review-deck'], [suggestion]);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
      <MoneyPrivacyProvider blur={false}><MoneyReviewQueue snapshot={snapshot} initialId={proposal.id}/></MoneyPrivacyProvider>
    </SnackbarProvider></MemoryRouter></QueryClientProvider>));
    const approve = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Approve');
    expect(approve()?.disabled).toBe(false);
    expect(host.textContent).not.toContain(suggestion.label);

    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(approve()?.disabled).toBe(true);
    expect(host.textContent).toContain(suggestion.label);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});

it('computes the safe-to-spend impact from the existing cash and reserve projections', () => {
  const snapshot = buildMoneyPersona();
  const expense = { ...pendingProposal(snapshot, { amountMinor: -6_000 }), kind: 'expense' };
  const settingsChange = pendingProposal(snapshot, { resource: 'money_settings', operation: 'update',
    patch: { reserveMinor: snapshot.settings.reserveMinor + 5_000 } });
  expect(reviewImpact(snapshot, { type: 'proposal', row: expense })).toBe(snapshot.safeToSpend!.value! - 6_000);
  expect(reviewImpact(snapshot, { type: 'proposal', row: settingsChange })).toBe(snapshot.safeToSpend!.value! - 5_000);
  expect(reviewImpactNote({ type: 'proposal', row: settingsChange })).toBeNull();
  expect(reviewImpact({ ...snapshot, safeToSpend: null }, { type: 'proposal', row: expense })).toBeNull();
});

it('shows the current cash forecast for both shapes of a purchase-only reserve rule', () => {
  const snapshot = buildMoneyPersona();
  const rule = { kind: 'reserve', limitMinor: snapshot.settings.reserveMinor + 5_000, effect: 'block' };
  for (const patch of [rule, { resource: 'money_policies', operation: 'create', patch: rule }]) {
    const item = { type: 'proposal' as const, row: { ...pendingProposal(snapshot, patch), kind: 'rule' } };
    expect(reviewImpact(snapshot, item)).toBe(snapshot.safeToSpend!.value);
    expect(reviewImpactNote(item)).toContain('checks a purchase');
    expect(reviewImpactNote(item)).toContain('protected reserve setting');
    expect(reviewImpact({ ...snapshot, safeToSpend: null }, item)).toBeNull();
  }
});

it.each(['approve', 'reject'] as const)('restores the %s review in the undo window and otherwise commits the actual proposal', async decision => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const snapshot = buildMoneyPersona();
  const proposal = pendingProposal(snapshot, { resource: 'money_wishlist', operation: 'add', target: { id: moneyId(5007) },
    expectedVersion: 0, patch: { title: 'Pencil supplies', amountMinor: 67_890, checkOn: '2026-12-01' } });
  snapshot.proposals = [proposal];
  const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({ state: snapshot }), setItem: () => {} } });
  const change = makeReviewChange({ type: 'proposal', row: proposal }, snapshot, decision)!;
  const command = vi.fn((value: MoneyCommand) => api.command(value));
  const expired = vi.fn(), finished = vi.fn(), failed = vi.fn();
  const start = () => runReviewChange({ apply: () => command(change.command!), expired, finished, failed });

  const undo = start();
  await vi.advanceTimersByTimeAsync(reviewUndoMs - 1);
  expect(undo()).toBe(true);
  await vi.advanceTimersByTimeAsync(reviewUndoMs);
  expect(command).not.toHaveBeenCalled();
  expect(finished).toHaveBeenCalledWith(true);
  expect((await api.snapshot()).proposals[0].status).toBe('pending');

  const lateUndo = start();
  await vi.advanceTimersByTimeAsync(reviewUndoMs);
  expect(lateUndo()).toBe(false);
  expect(expired).toHaveBeenCalledTimes(1);
  expect(command).toHaveBeenCalledExactlyOnceWith(change.command);
  expect(failed).not.toHaveBeenCalled();
  const saved = await api.snapshot();
  expect(saved.proposals[0].status).toBe(decision === 'approve' ? 'accepted' : 'rejected');
  expect(saved.wishlist.some(row => row.id === moneyId(5007))).toBe(decision === 'approve');
});

it('classifies a posted entry immediately and undoes it against the receipt version', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const snapshot = buildMoneyPersona();
  const row = uncategorisedEntry(snapshot);
  const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({ state: snapshot }), setItem: () => {} } });
  const categoryId = snapshot.categories[0].id;
  const item = { type: 'entry' as const, row };
  expect(makeReviewChange(item, snapshot, 'approve')).toBeNull();
  const change = makeReviewChange(item, snapshot, 'approve', { categoryId })!;
  if (!change.command || !change.inverse) throw new Error('Expected a reversible classification');
  const { command, inverse } = change;
  const failed = vi.fn(), finished = vi.fn();
  const undo = runReviewChange({ apply: () => api.command(command), revert: async receipt => {
    expect(receipt.status).toBe('applied');
    expect((await api.command(inverse(receipt))).status).toBe('applied');
  }, finished, failed });

  await vi.advanceTimersByTimeAsync(0);
  expect((await api.getEntry(row.id))?.categoryId).toBe(categoryId);
  expect(undo()).toBe(true);
  await vi.advanceTimersByTimeAsync(reviewUndoMs);
  expect(finished).toHaveBeenCalledWith(true);
  expect(failed).not.toHaveBeenCalled();
  expect((await api.getEntry(row.id))?.categoryId).toBeNull();
});

it('uses the live classification journal and latest receipt for lossless Undo', () => {
  const snapshot = buildMoneyPersona();
  snapshot.mode = 'live';
  const row = uncategorisedEntry(snapshot);
  row.classificationId = moneyId(6001);
  row.classificationVersion = 3;
  row.noteText = 'A note from the ledger';
  const categoryId = snapshot.categories[0].id;
  const completeSplits = [{ categoryId, amountBaseMinor: -row.amountMinor, noteText: row.noteText, tags: ['keep'] }];
  const change = makeReviewChange({ type: 'entry', row }, snapshot, 'approve', { categoryId, completeSplits })!;
  if (!change.command || !change.inverse) throw new Error('Expected a journaled classification');
  expect(change.command).toMatchObject({ resource: 'money_classifications', operation: 'classify', target: { id: row.classificationId }, expectedVersion: 3,
    patch: { splits: completeSplits } });
  expect(change.inverse({ operationId: change.command.operationId, status: 'applied', conflict: null, actionNo: 17,
    changed: [{ resource: 'money_classifications', id: row.classificationId, version: 4 }] })).toMatchObject({
    resource: 'money_classifications', operation: 'restore', target: { id: row.classificationId }, expectedVersion: 4, patch: { actionNo: 17 },
  });
});

it('does not leave an Undo action active past expiry while its write is pending', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const expired = vi.fn(), finished = vi.fn();
  const pending = Promise.withResolvers<void>();
  const undo = runReviewChange({ apply: () => pending.promise, expired, finished, failed: vi.fn() });
  await vi.advanceTimersByTimeAsync(reviewUndoMs);
  expect(expired).toHaveBeenCalledOnce();
  expect(finished).not.toHaveBeenCalled();
  expect(undo()).toBe(false);
  pending.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(finished).toHaveBeenCalledWith(false);
});

it('masks the queue and sheet amounts and omits the private chat details while hidden', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const snapshot = buildMoneyPersona();
  const proposal = pendingProposal(snapshot, { amountMinor: 67_890 });
  snapshot.proposals = [proposal];
  const query = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const show = (blur: boolean) => act(async () => { root.render(<QueryClientProvider client={query}>
    <MemoryRouter><SnackbarProvider><MoneyPrivacyProvider blur={blur}><MoneyReviewQueue snapshot={snapshot} initialId={proposal.id}/></MoneyPrivacyProvider></SnackbarProvider></MemoryRouter>
  </QueryClientProvider>); });
  try {
    await show(true);
    const dialog = host.querySelector('dialog');
    expect(dialog?.textContent).toContain('Safe to spend after this');
    expect(dialog?.textContent).toContain('Amount hidden');
    expect(host.textContent).not.toMatch(/678|3,340|Pencil supplies/);
    await show(false);
    expect(dialog?.textContent).toContain('Costs ₹678.90');
    expect(dialog?.textContent).toContain('₹3,340');
  } finally {
    await act(async () => { root.unmount(); });
    query.clear();
    host.remove();
  }
});

it('explains the purchase-only reserve in the review sheet alongside the unchanged cash forecast', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const snapshot = buildMoneyPersona();
  const proposal = { ...pendingProposal(snapshot, { resource: 'money_policies', operation: 'create',
    patch: { kind: 'reserve', effect: 'block', limitMinor: snapshot.settings.reserveMinor + 10_000 } }), kind: 'rule' };
  snapshot.proposals = [proposal];
  const query = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={query}>
      <MemoryRouter><SnackbarProvider><MoneyPrivacyProvider blur={false}>
        <MoneyReviewQueue snapshot={snapshot} initialId={proposal.id}/>
      </MoneyPrivacyProvider></SnackbarProvider></MemoryRouter>
    </QueryClientProvider>));
    const dialog = host.querySelector('dialog');
    expect(dialog?.querySelector('.money-review-impact')?.textContent).toMatch(/Safe to spend after this:\s*₹3,340/);
    expect(dialog?.textContent).toContain('This rule applies when Lemma checks a purchase.');
    expect(dialog?.textContent).toContain('The cash forecast uses your protected reserve setting.');
  } finally {
    await act(async () => root.unmount());
    query.clear();
    host.remove();
  }
});
