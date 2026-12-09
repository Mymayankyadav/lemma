import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {publishDeviceSessionChange} from '../../../src/data/deviceSession';
import type {MoneyCommand, MoneyConnection} from '../../../src/data/money/contract';
import {moneyGrantSignature, revokeMoneyGrantInWorker} from '../../../src/features/security/moneyGrantRevocation';
import type {RevocationWorkerContext} from '../../../src/features/security/revocationWorkerMessage';
import {SecurityCentre} from '../../../src/features/security/SecurityCentre';

const {snapshot, command} = vi.hoisted(() => ({snapshot: vi.fn(), command: vi.fn()}));
vi.mock('../../../src/data/env', async original => ({...await original<typeof import('../../../src/data/env')>(),
  supabaseUrl: 'https://lemma-fixture.supabase.co'}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/flags', () => ({isFlagOn: (flag: string) => ['v8Look', 'money', 'moneyChat'].includes(flag)}));
vi.mock('../../../src/data/money', async original => ({...await original<typeof import('../../../src/data/money')>(),
  getMoneyApi: () => ({mode: 'live', snapshot, command})}));
vi.mock('../../../src/features/security/TutorGrants', () => ({TutorGrants: () => null}));
vi.mock('../../../src/features/settings/v8/TutorConnector', () => ({TutorConnector: () => null}));

const id = (tail: string) => `00000000-0000-4000-8000-00000000000${tail}`;
const owner = id('1');
const maskedLabel = 'Budget chat hidden amount';
const revokeName = `Revoke Money grant for ${maskedLabel}`;
const pendingName = `Revoking Money grant for ${maskedLabel}`;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let cache: QueryClient;
let rows: MoneyConnection[];
let expiry: string;

function saveSession(sessionId: string) {
  const payload = btoa(JSON.stringify({sub: owner, session_id: sessionId}));
  localStorage.setItem('sb-lemma-fixture-auth-token', JSON.stringify({user: {id: owner}, access_token: `fixture.${payload}.test`}));
  publishDeviceSessionChange();
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  notifyManager.setNotifyFunction(callback => {void act(callback);});
  publishAuth({id: owner});
  saveSession(id('2'));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
  expiry = new Date(Date.now() + 60_000).toISOString();
  const grant: MoneyConnection = {id: id('4'), version: 3, label: 'Budget chat ₹5,000', scopes: ['money.context.basic'],
    purposes: ['general'], expiresAt: expiry, revokedAt: null, lastUsedAt: null};
  rows = [grant, {...grant, id: id('5'), label: 'Other active chat'},
    {...grant, id: id('6'), label: 'Expired chat', expiresAt: new Date(Date.now() - 1_000).toISOString()},
    {...grant, id: id('7'), label: 'Revoked chat', revokedAt: new Date().toISOString()}];
  snapshot.mockReset().mockImplementation(async () => ({connections: rows.map(row => ({...row})), settings: {timeZone: 'UTC'}}));
  command.mockReset().mockImplementation(async (request: MoneyCommand) => {
    const row = rows.find(row => row.id === request.target.id)!;
    row.version++;
    row.revokedAt = new Date().toISOString();
    return {status: 'applied', operationId: request.operationId,
      changed: [{resource: 'money_grants', id: row.id, version: row.version}]};
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
  localStorage.clear();
  publishAuth(null);
  notifyManager.setNotifyFunction(callback => callback());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function mount() {
  return act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={['/settings?section=security&view=connections']}><SecurityCentre/></MemoryRouter>
  </QueryClientProvider>));
}

const button = (name: string) => [...host.querySelectorAll('button')].find(row => (row.getAttribute('aria-label') ?? row.textContent) === name);
const waitFor = (assertion: () => void) => vi.waitFor(async () => {await act(async () => {}); assertion();});
const tick = (milliseconds: number) => act(async () => {await vi.advanceTimersByTimeAsync(milliseconds);});
const click = (name: string) => act(async () => button(name)!.click());

test('Security shows active Money grants and Undo cancels an exact deferred revoke before dispatch', async () => {
  await mount();
  await waitFor(() => expect(button(revokeName)).toBeDefined());
  const card = button(revokeName)!.closest('article')!;
  expect(card.querySelector('h3')?.textContent).toBe(maskedLabel);
  expect(card.querySelector('time')?.dateTime).toBe(expiry);
  expect(host.innerHTML).not.toMatch(/5,000|Expired chat|Revoked chat/);

  vi.useFakeTimers();
  await click(revokeName);
  expect(button(pendingName)?.disabled).toBe(true);
  expect(button(`Undo revoke Money grant for ${maskedLabel}`)).toBeDefined();
  await tick(4_999);
  expect(command).not.toHaveBeenCalled();
  await click('Undo');
  await tick(5_000);
  expect(command).not.toHaveBeenCalled();
  expect(rows[0].revokedAt).toBeNull();

  await click(revokeName);
  await tick(4_999);
  expect(command).not.toHaveBeenCalled();
  await tick(1);
  await waitFor(() => expect(card.isConnected).toBe(false));
  expect(command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({resource: 'money_grants', operation: 'revoke',
    target: {id: id('4')}, expectedVersion: 3, patch: {}}));
  expect(snapshot.mock.invocationCallOrder[1]).toBeLessThan(command.mock.invocationCallOrder[0]);
  expect(rows[1].revokedAt).toBeNull();
});

test('Security drops a queued Money revoke when the fresh grant has different permissions', async () => {
  await mount();
  await waitFor(() => expect(button(revokeName)).toBeDefined());
  vi.useFakeTimers();
  await click(revokeName);
  rows[0].scopes = ['money.context.basic', 'money.evaluate'];
  await tick(5_000);
  await waitFor(() => expect(host.textContent).toContain('Money grant changed'));
  expect(command).not.toHaveBeenCalled();
  expect(rows[0].revokedAt).toBeNull();
});

test('Security fences a Money revoke that was awaiting the fresh grant when the same owner session changed', async () => {
  await mount();
  await waitFor(() => expect(button(revokeName)).toBeDefined());
  let finishRead!: () => void;
  snapshot.mockImplementationOnce(() => new Promise(resolve => {
    finishRead = () => resolve({connections: rows, settings: {timeZone: 'UTC'}});
  }));
  vi.useFakeTimers();
  await click(revokeName);
  await tick(5_000);
  await waitFor(() => expect(finishRead).toBeTypeOf('function'));
  await act(async () => {saveSession(id('3')); finishRead();});
  expect(command).not.toHaveBeenCalled();
  expect(rows[0].revokedAt).toBeNull();
});

test('Security respects the Money app lock before loading or showing grant details', async () => {
  localStorage.setItem(`lemma.money.web-lock.v1.${owner}`, JSON.stringify({
    salt: btoa('\0'.repeat(16)), check: btoa('\0'.repeat(32)), failures: 0, retryAt: 0,
  }));
  await mount();
  await waitFor(() => expect(host.textContent).toContain('Unlock Money to review its chat grants.'));
  expect(host.querySelector('a[href="/money/connections"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Budget chat');
  expect(snapshot).not.toHaveBeenCalled();
});

test.each([
  {label: 'current grant and session', versionChanged: false, sessionCurrent: true, expected: 'revoked'},
  {label: 'changed grant', versionChanged: true, sessionCurrent: true, expected: 'changed'},
  {label: 'changed session', versionChanged: false, sessionCurrent: false, expected: 'changed'},
])('the Money worker checks the $label before dispatch', async ({versionChanged, sessionCurrent, expected}) => {
  const grant = rows[0];
  let readComplete = false;
  const rpc = vi.fn((name: string, args?: {p: MoneyCommand}) => ({abortSignal: async () => {
    if (name === 'money_snapshot') {
      await Promise.resolve();
      readComplete = true;
      return {data: {connections: [{...grant, version: grant.version + Number(versionChanged)}]}, error: null};
    }
    const request = args!.p;
    return {data: {status: 'applied', operationId: request.operationId,
      changed: [{resource: 'money_grants', id: grant.id, version: grant.version + 1}]}, error: null};
  }}));
  const sessionIsCurrent = vi.fn(async () => {
    expect(readComplete).toBe(true);
    return sessionCurrent;
  });
  const signal = new AbortController().signal;
  const outcome = await revokeMoneyGrantInWorker({kind: 'money-grant', id: grant.id, signature: moneyGrantSignature(grant)},
    {db: {rpc} as unknown as RevocationWorkerContext['db'], ownerId: owner, signal, sessionIsCurrent});
  expect(outcome).toBe(expected);
  expect(rpc).toHaveBeenNthCalledWith(1, 'money_snapshot');
  if (expected === 'revoked') {
    expect(rpc).toHaveBeenNthCalledWith(2, 'money_command', {p: expect.objectContaining({resource: 'money_grants', operation: 'revoke',
      target: {id: grant.id}, expectedVersion: grant.version, patch: {}})});
    expect(sessionIsCurrent.mock.invocationCallOrder[0]).toBeGreaterThan(rpc.mock.invocationCallOrder[0]);
    expect(sessionIsCurrent.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[1]);
  } else expect(rpc).toHaveBeenCalledTimes(1);
});
