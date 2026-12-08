import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MoneyApi } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { makeMoneyCommand } from '../../../src/data/money/value';
import { MONEY_PERSONA_AS_OF } from '../../../src/data/money/persona';
import { moneyScreenFixture } from '../../fixtures/os-f6-money';
import { editedProposalCommands } from '../../../src/features/money/proposalEditor';

const current = vi.hoisted(() => ({ api: null as MoneyApi | null, profile: 'default' }));
vi.mock('../../../src/data/money', () => ({ getMoneyApi: () => current.api! }));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'demo', getDemoProfile: () => current.profile }));
const previous = window.location.href;
beforeEach(() => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.useFakeTimers(); vi.setSystemTime(new Date(MONEY_PERSONA_AS_OF));
  current.profile = 'default';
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
    status: command === commands[1] ? 'rejected' : 'applied', changed: [], actionNo: null, conflict: null}));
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
