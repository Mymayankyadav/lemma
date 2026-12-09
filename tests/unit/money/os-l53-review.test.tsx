import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { authOwner } from '../../../src/data/authBoundary';
import { setMoneyApiForTests } from '../../../src/data/money';
import type { MoneyCommand, MoneyProposal, MoneyReceipt, MoneySnapshot } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import * as moneyOutbox from '../../../src/data/money/outbox';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import type { MoneyReviewItem } from '../../../src/data/money/review';
import { makeMoneyCommand } from '../../../src/data/money/value';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { announcePendingMoneyChange, cancelPendingMoneyChange, moneyUndoMs, stageMoneyChange } from '../../../src/features/money/pendingMoneyChanges';
import { MoneyReviewQueue } from '../../../src/features/money/ReviewQueue';
import { makeReviewChange, mergeReviewQueue, reviewImpact, reviewImpactNote, reviewKey, reviewVersionKey } from '../../../src/features/money/reviewQueueModel';
import { SnackbarProvider } from '../../../src/ui/v8';

const initialUrl = window.location.href;
afterEach(() => {
  setMoneyApiForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', initialUrl);
});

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

it('keeps a posted expense reviewable when its category is outside the snapshot projection', () => {
  const snapshot = { ...buildMoneyPersona(), mode: 'live' as const, proposals: [], wishlist: [] };
  const [entry, categorised] = snapshot.entries.filter(row => row.kind === 'expense');
  entry.categoryId = moneyId(6003);
  snapshot.entries = [entry, categorised];

  expect(mergeReviewQueue(snapshot, [], false).map(reviewKey)).toEqual([`entry:${entry.id}`]);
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

it.each(['stale', 'current'] as const)('cancels a %s suggestion rejection before submitting its dismissal', async freshness => {
  const snapshot = { ...buildMoneyPersona(), mode: 'live' as const, proposals: [], wishlist: [] };
  const entry = { ...uncategorisedEntry(snapshot), merchantText: 'Entry awaiting a category' };
  snapshot.entries = [entry];
  const suggestion: MoneyReviewItem = { id: moneyId(5010), version: 1, refId: entry.id, kind: 'category_uncertain',
    label: 'Category suggestion', detail: '', priority: 1, dueOn: null, status: 'open', meta: {},
    watermark: freshness === 'stale' ? 'older-snapshot' : snapshot.watermark };
  let open = true;
  const command = vi.fn(async (request: MoneyCommand): Promise<MoneyReceipt> => {
    open = false;
    return { operationId: request.operationId, status: 'applied', changed: [{ resource: 'money_review_items', id: suggestion.id, version: 2 }],
      actionNo: null, conflict: null };
  });
  window.history.replaceState(null, '', '/?demo=0&flags=money,v8Look');
  const binding = vi.spyOn(moneyOutbox, 'moneyOutboxBinding').mockReturnValue(`demo:review-test-${freshness}`);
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
    const button = (label: string) => [...host.querySelectorAll('button')].find(row => row.textContent?.trim() === label);
    const reject = () => button('Reject');
    const suggestionRow = () => [...host.querySelectorAll<HTMLButtonElement>('.money-review-list button')]
      .find(row => row.textContent?.includes(suggestion.label));
    const entryInQueue = () => Boolean(host.querySelector('.money-review-list')?.textContent?.includes(entry.merchantText));
    expect(reject()).toBeDefined();
    expect(entryInQueue()).toBe(freshness === 'stale');

    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await act(async () => reject()!.click());
    expect(suggestionRow()).toBeUndefined();
    expect(entryInQueue()).toBe(freshness === 'stale');
    await act(async () => vi.advanceTimersByTimeAsync(moneyUndoMs - 1));
    expect(command).not.toHaveBeenCalled();
    await act(async () => button('Undo')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(moneyUndoMs));
    expect(command).not.toHaveBeenCalled();
    await act(async () => suggestionRow()!.click());
    await act(async () => reject()!.click());
    await act(async () => vi.advanceTimersByTimeAsync(moneyUndoMs));
    expect(command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ resource: 'money_review_items', operation: 'dismiss',
      expectedVersion: suggestion.version, target: { id: suggestion.id } }));
    expect(suggestionRow()).toBeUndefined();
    expect(entryInQueue()).toBe(freshness === 'stale');
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    binding.mockRestore();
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
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const snapshot = buildMoneyPersona();
  const proposal = pendingProposal(snapshot, { resource: 'money_wishlist', operation: 'add', target: { id: moneyId(5007) },
    expectedVersion: 0, patch: { title: 'Pencil supplies', amountMinor: 67_890, checkOn: '2026-12-01' } });
  snapshot.proposals = [proposal];
  const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({ state: snapshot }), setItem: () => {} } });
  setMoneyApiForTests(api);
  const command = vi.spyOn(api, 'command');
  const payload = makeReviewChange({ type: 'proposal', row: proposal }, snapshot, decision)!.command!;
  const start = () => stageMoneyChange({ commands: [payload], kind: 'review', refs: [], message: 'Decision saved.' });

  const waiting = await start();
  await vi.advanceTimersByTimeAsync(moneyUndoMs - 1);
  expect(await cancelPendingMoneyChange(waiting.id)).toBe(true);
  await vi.advanceTimersByTimeAsync(moneyUndoMs);
  expect(command).not.toHaveBeenCalled();
  expect((await api.snapshot()).proposals[0].status).toBe('pending');

  const sent = await start();
  await vi.advanceTimersByTimeAsync(moneyUndoMs);
  expect(await cancelPendingMoneyChange(sent.id)).toBe(false);
  expect(command).toHaveBeenCalledExactlyOnceWith(payload);
  const saved = await api.snapshot();
  expect(saved.proposals[0].status).toBe(decision === 'approve' ? 'accepted' : 'rejected');
  expect(saved.wishlist.some(row => row.id === moneyId(5007))).toBe(decision === 'approve');
});

it('cancels a posted entry classification without a write or inverse', async () => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const snapshot = buildMoneyPersona();
  const row = uncategorisedEntry(snapshot);
  const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({ state: snapshot }), setItem: () => {} } });
  setMoneyApiForTests(api);
  const command = vi.spyOn(api, 'command');
  const categoryId = snapshot.categories[0].id;
  const item = { type: 'entry' as const, row };
  expect(makeReviewChange(item, snapshot, 'approve')).toBeNull();
  const payload = makeReviewChange(item, snapshot, 'approve', { categoryId })!.command!;
  const start = () => stageMoneyChange({ commands: [payload], kind: 'review', refs: [], message: 'Classification saved.' });

  const waiting = await start();
  await vi.advanceTimersByTimeAsync(moneyUndoMs - 1);
  expect(command).not.toHaveBeenCalled();
  expect(await cancelPendingMoneyChange(waiting.id)).toBe(true);
  await vi.advanceTimersByTimeAsync(moneyUndoMs);
  expect(command).not.toHaveBeenCalled();
  expect((await api.getEntry(row.id))?.categoryId).toBeNull();

  await start();
  await vi.advanceTimersByTimeAsync(moneyUndoMs);
  expect(command).toHaveBeenCalledExactlyOnceWith(payload);
  expect((await api.getEntry(row.id))?.categoryId).toBe(categoryId);
});

it('targets the live classification version and keeps complete split notes and tags', () => {
  const snapshot = buildMoneyPersona();
  snapshot.mode = 'live';
  const row = uncategorisedEntry(snapshot);
  row.classificationId = moneyId(6001);
  row.classificationVersion = 3;
  row.noteText = 'A note from the ledger';
  const categoryId = snapshot.categories[0].id;
  const completeSplits = [{ categoryId, amountBaseMinor: -row.amountMinor, noteText: row.noteText, tags: ['keep'] }];
  expect(makeReviewChange({ type: 'entry', row }, snapshot, 'approve', { categoryId })).toBeNull();
  const change = makeReviewChange({ type: 'entry', row }, snapshot, 'approve', { categoryId, completeSplits })!;
  expect(change.command).toMatchObject({ resource: 'money_classifications', operation: 'classify', target: { id: row.classificationId }, expectedVersion: 3,
    patch: { splits: completeSplits } });
});

it('returns an entry to review after a later classification makes it uncategorised again', async () => {
  window.history.replaceState(null, '', '/?demo=0&flags=money,v8Look');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const snapshot = { ...buildMoneyPersona(), mode: 'live' as const, proposals: [], wishlist: [] };
  const entry = { ...uncategorisedEntry(snapshot), merchantText: 'Mosaic supplies', classificationId: moneyId(6002), classificationVersion: 3 };
  const categoryId = snapshot.categories[0].id;
  const item = { type: 'entry' as const, row: entry };
  const command = makeReviewChange(item, snapshot, 'approve', { categoryId, completeSplits: [{ categoryId, amountBaseMinor: -entry.amountMinor }] })!.command!;
  const binding = vi.spyOn(moneyOutbox, 'moneyOutboxBinding').mockReturnValue('demo:review-test-reclassify');
  setMoneyApiForTests({ ...createDemoMoneyApi(), mode: 'live', reviewQueue: async () => [], command: async request => ({
    operationId: request.operationId, status: 'applied', actionNo: 1, conflict: null,
    changed: [{ resource: request.resource, id: request.target.id, version: 4 }],
  }) });
  const client = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (row: typeof entry) => act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
    <MoneyPrivacyProvider blur={false}><MoneyReviewQueue snapshot={{ ...snapshot, entries: [row] }}/></MoneyPrivacyProvider>
  </SnackbarProvider></MemoryRouter></QueryClientProvider>));
  const ledgerItem = () => host.querySelector('.money-review-list')?.textContent ?? '';
  try {
    await render(entry);
    expect(ledgerItem()).toContain(entry.merchantText);
    await act(async () => {
      await stageMoneyChange({ commands: [command], kind: 'review', refs: [reviewVersionKey(item)], message: 'Classification saved.' });
      await vi.advanceTimersByTimeAsync(moneyUndoMs);
    });
    expect(ledgerItem()).not.toContain(entry.merchantText);
    await render({ ...entry, categoryId, classificationVersion: 4 });
    expect(ledgerItem()).not.toContain(entry.merchantText);
    await render({ ...entry, classificationVersion: 5 });
    expect(ledgerItem()).toContain(entry.merchantText);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    binding.mockRestore();
  }
});

it('does not leave an Undo action active past expiry while its write is pending', async () => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const api = createDemoMoneyApi();
  const pending = Promise.withResolvers<MoneyReceipt>();
  const command = vi.spyOn(api, 'command').mockReturnValue(pending.promise);
  setMoneyApiForTests(api);
  const payload = makeMoneyCommand('money_proposals', 'reject', {}, moneyId(5001), 1);
  const row = await stageMoneyChange({ commands: [payload], kind: 'review', refs: [], message: 'Decision saved.' });
  const dismiss = vi.fn(() => true);
  announcePendingMoneyChange(row, () => dismiss, 'Decision saved.', () => true);
  await vi.advanceTimersByTimeAsync(moneyUndoMs - 1);
  expect(command).not.toHaveBeenCalled();
  expect(dismiss).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(dismiss).toHaveBeenCalledOnce();
  expect(command).toHaveBeenCalledExactlyOnceWith(payload);
  expect(await cancelPendingMoneyChange(row.id)).toBe(false);
  pending.resolve({ operationId: payload.operationId, status: 'applied', actionNo: null, changed: [], conflict: null });
  await vi.advanceTimersByTimeAsync(0);
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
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
