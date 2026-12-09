import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MoneyApi } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { makeMoneyCommand } from '../../../src/data/money/value';
import { MONEY_PERSONA_AS_OF } from '../../../src/data/money/persona';
import { moneyScreenFixture } from '../../fixtures/os-f6-money';
import { editedProposalCommands } from '../../../src/features/money/proposalEditor';

const current = vi.hoisted(() => ({ api: null as MoneyApi | null, profile: 'default', queue: vi.fn() }));
vi.mock('../../../src/data/money', () => ({ getMoneyApi: () => current.api! }));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'demo', getDemoProfile: () => current.profile }));
vi.mock('../../../src/data/money/outbox', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/money/outbox')>(),
  queueMoneyCommand: (command: unknown) => current.queue(command),
}));
const previous = window.location.href;
beforeEach(() => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.useFakeTimers(); vi.setSystemTime(new Date(MONEY_PERSONA_AS_OF));
  current.profile = 'default';
  current.queue.mockReset().mockResolvedValue(undefined);
  for (const key of Object.keys(localStorage)) if (key.startsWith('lemma.money.pending-change.')) localStorage.removeItem(key);
  const snapshot = moneyScreenFixture();
  current.api = createDemoMoneyApi({storage: {getItem: () => JSON.stringify({state: snapshot}), setItem: () => {}}});
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, '', previous); });

it.each(['approve', 'reject'] as const)('persists %s before acknowledgement and recovers its original command after a complete module reload', async operation => {
  const snapshot = await current.api!.snapshot();
  const proposal = snapshot.proposals[0];
  const command = makeMoneyCommand('money_proposals', operation, {}, proposal.id, proposal.version);
  const sent = vi.spyOn(current.api!, 'command');
  const before = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await before.stageMoneyChange({commands: [command], refs: [`proposal:${proposal.id}:1`], kind: 'review', message: 'Review saved on this device.'});
  expect(JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!).commands).toEqual([command]);
  expect(Object.keys(localStorage)).toContain(`lemma.money.pending-change.${row.id}`);
  vi.clearAllTimers(); vi.resetModules(); // Nothing from the old page's Map or timer can finish this write.
  const after = await import('../../../src/features/money/pendingMoneyChanges');
  vi.useFakeTimers(); vi.setSystemTime(row.deadline - 4000);
  await after.recoverPendingMoneyChanges();
  await vi.advanceTimersByTimeAsync(4000);
  expect(sent).toHaveBeenCalledExactlyOnceWith(command);
  const receipt = await sent.mock.results[0].value;
  expect(receipt.status, JSON.stringify(receipt)).toBe('applied');
  expect((await current.api!.snapshot()).proposals[0].status).toBe(operation === 'approve' ? 'accepted' : 'rejected');
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('restores a staged bill on Undo after reload and never sends its cancelled command', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const command = makeMoneyCommand('money_obligations', 'mark_paid', {}, bill.id, bill.version);
  const sent = vi.spyOn(current.api!, 'command');
  const before = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await before.stageMoneyChange({commands: [command], refs: [`bill:${bill.id}:1`], kind: 'bill', message: 'Commitment saved.'});
  vi.clearAllTimers(); vi.resetModules();
  const after = await import('../../../src/features/money/pendingMoneyChanges');
  vi.useFakeTimers(); vi.setSystemTime(row.deadline - 4000);
  await after.recoverPendingMoneyChanges();
  expect(Date.now()).toBeLessThan(row.deadline);
  expect(await after.cancelPendingMoneyChange(row.id)).toBe(true);
  await vi.advanceTimersByTimeAsync(10000);
  expect(sent).not.toHaveBeenCalled();
  expect((await current.api!.snapshot()).obligations[0].status).toBe('scheduled');
});

it('does not recreate a journal record when Undo wins a race with another tab’s send', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const command = makeMoneyCommand('money_obligations', 'mark_paid', {}, bill.id, bill.version);
  const sent = vi.spyOn(current.api!, 'command');
  const firstTab = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await firstTab.stageMoneyChange({commands: [command], refs: [`bill:${bill.id}:1`], kind: 'bill', message: 'Commitment saved.'});
  vi.resetModules();
  const secondTab = await import('../../../src/features/money/pendingMoneyChanges');
  await secondTab.recoverPendingMoneyChanges();

  vi.setSystemTime(row.deadline);
  const sending = secondTab.sendPendingMoneyChange(row.id);
  vi.setSystemTime(row.deadline - 1);
  expect(await firstTab.cancelPendingMoneyChange(row.id)).toBe(true);
  await sending;

  expect(sent).not.toHaveBeenCalled();
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('refuses a stale Undo when another tab has already claimed the journal record', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const command = makeMoneyCommand('money_obligations', 'mark_paid', {}, bill.id, bill.version);
  const apply = current.api!.command.bind(current.api!);
  let reachedCommand!: () => void;
  let release!: () => void;
  const reached = new Promise<void>(resolve => { reachedCommand = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  const sent = vi.spyOn(current.api!, 'command').mockImplementationOnce(async input => {
    reachedCommand();
    await hold;
    return apply(input);
  });
  const firstTab = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await firstTab.stageMoneyChange({commands: [command], refs: [`bill:${bill.id}:1`], kind: 'bill', message: 'Commitment saved.'});
  vi.resetModules();
  const secondTab = await import('../../../src/features/money/pendingMoneyChanges');
  await secondTab.recoverPendingMoneyChanges();

  vi.setSystemTime(row.deadline);
  const sending = secondTab.sendPendingMoneyChange(row.id);
  await reached;
  let undone: boolean;
  try {
    vi.setSystemTime(row.deadline - 1);
    undone = await firstTab.cancelPendingMoneyChange(row.id);
  } finally { release(); }
  await sending;
  expect(undone).toBe(false);
  expect(sent).toHaveBeenCalledExactlyOnceWith(command);
});

it('releases a pending item in both tabs after the claimed send finishes', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const command = makeMoneyCommand('money_obligations', 'mark_paid', {}, bill.id, bill.version);
  const refs = [`bill:${bill.id}:1`];
  const apply = current.api!.command.bind(current.api!);
  let reachedCommand!: () => void;
  let release!: () => void;
  const reached = new Promise<void>(resolve => { reachedCommand = resolve; });
  const hold = new Promise<void>(resolve => { release = resolve; });
  const sent = vi.spyOn(current.api!, 'command').mockImplementationOnce(async input => {
    reachedCommand();
    await hold;
    return apply(input);
  });
  const firstTab = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await firstTab.stageMoneyChange({commands: [command], refs, kind: 'bill', message: 'Commitment saved.'});
  vi.resetModules();
  const secondTab = await import('../../../src/features/money/pendingMoneyChanges');
  await secondTab.recoverPendingMoneyChanges();

  try {
    await vi.advanceTimersByTimeAsync(5000);
    await reached;
    expect(sent).toHaveBeenCalledExactlyOnceWith(command);
  } finally { release(); }
  await vi.advanceTimersByTimeAsync(1000);
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
  const retry = await secondTab.stageMoneyChange({kind: 'bill', refs, message: 'Commitment saved.',
    commands: [makeMoneyCommand('money_obligations', 'skip', {}, bill.id, bill.version + 1)]});
  expect(await secondTab.cancelPendingMoneyChange(retry.id)).toBe(true);
  expect(sent).toHaveBeenCalledExactlyOnceWith(command);
});

it('lets an observing tab retry a stalled send with the original operation ID', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const command = makeMoneyCommand('money_obligations', 'mark_paid', {}, bill.id, bill.version);
  const apply = current.api!.command.bind(current.api!);
  const lostResponse = new Promise<never>(() => {});
  const sent = vi.spyOn(current.api!, 'command').mockImplementationOnce(async input => {
    await apply(input);
    return lostResponse;
  });
  const firstTab = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await firstTab.stageMoneyChange({commands: [command], refs: [`bill:${bill.id}:1`], kind: 'bill', message: 'Commitment saved.'});
  vi.resetModules();
  const secondTab = await import('../../../src/features/money/pendingMoneyChanges');
  await secondTab.recoverPendingMoneyChanges();

  await vi.advanceTimersByTimeAsync(5000);
  await vi.advanceTimersByTimeAsync(29_000);
  await secondTab.sendPendingMoneyChange(row.id);
  expect(sent).toHaveBeenCalledExactlyOnceWith(command);

  await vi.advanceTimersByTimeAsync(1000);
  await secondTab.sendPendingMoneyChange(row.id);
  expect(sent.mock.calls).toEqual([[command], [command]]);
  expect((await current.api!.snapshot()).obligations[0].version).toBe(bill.version + 1);
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('retains an uncertain response and retries the same operation without applying its effect twice', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const command = makeMoneyCommand('money_obligations', 'mark_paid', {}, bill.id, bill.version);
  const actual = current.api!.command.bind(current.api!);
  const sent = vi.spyOn(current.api!, 'command').mockImplementationOnce(async value => { await actual(value); throw new Error('Connection closed'); });
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({commands: [command], refs: [`bill:${bill.id}:1`], kind: 'bill', message: 'Commitment saved.'});
  await vi.advanceTimersByTimeAsync(5000);
  expect(JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!).status).toBe('retry');
  await module.sendPendingMoneyChange(row.id);
  expect(sent.mock.calls).toEqual([[command], [command]]);
  expect((await current.api!.snapshot()).obligations[0].version).toBe(bill.version + 1);
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('does not replay another account or profile and can finish when the original binding returns', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const sent = vi.spyOn(current.api!, 'command');
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({commands: [makeMoneyCommand('money_obligations', 'skip', {}, bill.id, bill.version)],
    refs: [`bill:${bill.id}:1`], kind: 'bill', message: 'Commitment saved.'});
  current.profile = 'another';
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).not.toHaveBeenCalled();
  current.profile = 'default';
  await module.sendPendingMoneyChange(row.id);
  expect(sent).toHaveBeenCalledOnce();
});

it('stops an edited proposal before any new effect when another device has already approved the original', async () => {
  const proposal = (await current.api!.snapshot()).proposals[0];
  const commands = editedProposalCommands(proposal, {...proposal.patch.patch as Record<string, unknown>, amountMinor: 32500}, 'demo')!;
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({commands, refs: [`proposal:${proposal.id}:1`], kind: 'review', message: 'Edited change saved.'});
  const winner = await current.api!.command(makeMoneyCommand('money_proposals', 'approve', {}, proposal.id, proposal.version));
  expect(winner.status).toBe('applied');
  const sent = vi.spyOn(current.api!, 'command');
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent.mock.calls.map(([command]) => [command.resource, command.operation])).toEqual([['money_proposals', 'reject']]);
  expect((await current.api!.snapshot()).reservations.filter(value => value.label === 'Weekend reserve').map(value => value.amountMinor)).toEqual([20000]);
  expect(JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!).status).toBe('conflict');
});

it('keeps a rejected replacement draft editable and retries only unfinished commands after the original was resolved', async () => {
  const original = (await current.api!.snapshot()).proposals[0];
  const proposal = {...original, kind: 'envelope', patch: {label: 'Food budget', period: 'month', budgetMinor: 10000}};
  const commands = editedProposalCommands(proposal, {...proposal.patch, budgetMinor: 25000}, 'live')!;
  const sent = vi.spyOn(current.api!, 'command').mockImplementation(async command => ({operationId: command.operationId,
    status: command.operationId === commands[1].operationId ? 'rejected' : 'applied', changed: [], actionNo: null, conflict: null}));
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({commands, refs: [`proposal:${proposal.id}:1`], kind: 'review', message: 'Edited change saved.'});
  await vi.advanceTimersByTimeAsync(5000);
  const saved = JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!);
  expect(saved.completedCommands).toBe(1);
  expect(module.pendingMoneyEdit(saved)).toEqual({label: 'Food budget', period: 'month', budgetMinor: 25000});
  await module.dismissPendingMoneyConflict(row.id);
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).not.toBeNull();
  await module.retryPendingMoneyEdit(row.id, {label: 'Edited food budget', period: 'month', budgetMinor: 27500});
  await vi.advanceTimersByTimeAsync(1);
  expect(sent.mock.calls.map(([command]) => command.operation)).toEqual(['reject', 'create', 'create', 'approve']);
  expect(sent.mock.calls[2][0].operationId).not.toBe(commands[1].operationId);
  expect(sent.mock.calls[2][0].patch.payload).toMatchObject({budgetMinor: 27500});
  expect(sent.mock.calls[3][0].target.id).toBe(sent.mock.calls[2][0].target.id);
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('retains the created pending replacement for a fresh review when its final approval fails', async () => {
  const original = (await current.api!.snapshot()).proposals[0];
  const proposal = {...original, kind: 'envelope', patch: {label: 'Food budget', period: 'month', budgetMinor: 10000}};
  const commands = editedProposalCommands(proposal, {...proposal.patch, budgetMinor: -100}, 'live')!;
  vi.spyOn(current.api!, 'command').mockImplementation(async command => ({operationId: command.operationId,
    status: command.operation === 'approve' ? 'rejected' : 'applied', changed: [], actionNo: null, conflict: null}));
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({commands, refs: [`proposal:${proposal.id}:1`], kind: 'review', message: 'Edited change saved.'});
  await vi.advanceTimersByTimeAsync(5000);
  const saved = JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!);
  expect(saved.completedCommands).toBe(2);
  expect(module.pendingMoneyEdit(saved)).toBeNull();
  expect(module.pendingReplacementId(saved)).toBe(commands[1].target.id);
});

it('cancels an offline Log before it reaches automatic sync, even after connectivity returns', async () => {
  const account = (await current.api!.snapshot()).accounts[0];
  const command = makeMoneyCommand('money_entries', 'create_manual', {accountId: account.id, valueOn: '2026-10-31',
    amountMinor: -4225, currency: 'INR', merchantText: 'Evening canteen', noteText: 'Private backdated entry'});
  const sent = vi.spyOn(current.api!, 'command');
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({kind: 'capture', delivery: 'outbox', commands: [command], refs: [`capture:${command.target.id}`],
    message: 'Entry saved on this device.'});
  expect(current.queue).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  window.dispatchEvent(new Event('online'));
  expect(await module.cancelPendingMoneyChange(row.id)).toBe(true);
  await vi.advanceTimersByTimeAsync(10000);
  expect(current.queue).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('recovers an offline capture after reload and releases its original operation only when Undo expires', async () => {
  const account = (await current.api!.snapshot()).accounts[0];
  const command = makeMoneyCommand('money_entries', 'create_manual', {accountId: account.id, valueOn: '2026-10-31',
    amountMinor: -4225, currency: 'INR', merchantText: 'Evening canteen'});
  const sent = vi.spyOn(current.api!, 'command');
  const before = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await before.stageMoneyChange({kind: 'capture', delivery: 'outbox', commands: [command], refs: [`capture:${command.target.id}`],
    message: 'Entry saved on this device.'});
  vi.clearAllTimers(); vi.resetModules();
  const after = await import('../../../src/features/money/pendingMoneyChanges');
  vi.setSystemTime(row.deadline - 4000);
  await after.recoverPendingMoneyChanges();
  await vi.advanceTimersByTimeAsync(3999);
  expect(current.queue).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(current.queue).toHaveBeenCalledExactlyOnceWith(command);
  expect(sent).not.toHaveBeenCalled();
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).toBeNull();
});

it('refuses to queue review commands through the manual-entry outbox', async () => {
  const proposal = (await current.api!.snapshot()).proposals[0];
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  await expect(module.stageMoneyChange({kind: 'capture', delivery: 'outbox', refs: ['invalid'], message: 'Invalid',
    commands: [makeMoneyCommand('money_proposals', 'approve', {}, proposal.id, proposal.version)]})).rejects.toThrow('cannot be saved offline');
  expect(current.queue).not.toHaveBeenCalled();
});

it('stops a categorisation edit if its source watermark changed before the first decision', async () => {
  const original = (await current.api!.snapshot()).proposals[0];
  const sent = vi.spyOn(current.api!, 'command');
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({kind: 'review', refs: [`proposal:${original.id}:1`], message: 'Edited classification saved.',
    proposalSourceHash: 'older-cash-and-classification-state',
    commands: [makeMoneyCommand('money_proposals', 'reject', {}, original.id, original.version)]});
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!).status).toBe('conflict');
  expect((await current.api!.snapshot()).proposals[0].status).toBe('pending');
});

it('retains a categorisation replacement for fresh review if its source changed during creation', async () => {
  const snapshot = await current.api!.snapshot();
  const original = snapshot.proposals[0];
  const replacementId = crypto.randomUUID();
  const commands = [makeMoneyCommand('money_proposals', 'reject', {}, original.id, original.version),
    makeMoneyCommand('money_proposals', 'create', {kind: 'categorise', payload: {items: []}}, replacementId),
    makeMoneyCommand('money_proposals', 'approve', {}, replacementId, 1)];
  vi.spyOn(current.api!, 'snapshot').mockResolvedValueOnce(snapshot).mockResolvedValue({...snapshot,
    proposals: [{...original, id: replacementId, snapshotHash: 'changed-during-create'}]});
  const sent = vi.spyOn(current.api!, 'command').mockImplementation(async command => ({operationId: command.operationId,
    status: 'applied', changed: [], actionNo: null, conflict: null}));
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({kind: 'review', refs: [`proposal:${original.id}:1`], message: 'Edited classification saved.',
    proposalSourceHash: snapshot.watermark, commands});
  await vi.advanceTimersByTimeAsync(5000);
  expect(sent.mock.calls.map(([command]) => command.operation)).toEqual(['reject', 'create']);
  const saved = JSON.parse(localStorage.getItem(`lemma.money.pending-change.${row.id}`)!);
  expect(saved.status).toBe('conflict');
  expect(module.pendingReplacementId(saved)).toBe(replacementId);
});

it('clears decoded pending changes and timers at the account boundary', async () => {
  const bill = (await current.api!.snapshot()).obligations[0];
  const sent = vi.spyOn(current.api!, 'command');
  const module = await import('../../../src/features/money/pendingMoneyChanges');
  const row = await module.stageMoneyChange({kind: 'bill', refs: [`bill:${bill.id}:1`], message: 'Commitment saved.',
    commands: [makeMoneyCommand('money_obligations', 'skip', {}, bill.id, bill.version)]});
  (await import('../../../src/data/authBoundary')).publishAuth(null);
  await vi.advanceTimersByTimeAsync(10000);
  await module.sendPendingMoneyChange(row.id);
  expect(sent).not.toHaveBeenCalled();
  expect(localStorage.getItem(`lemma.money.pending-change.${row.id}`)).not.toBeNull();
});
