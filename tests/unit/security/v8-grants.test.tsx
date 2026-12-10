// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act, useRef, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Link, MemoryRouter, useSearchParams} from 'react-router';
import {notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import type {SiteAccessEntry} from '../../../src/contracts';
import {publishAuth} from '../../../src/data/authBoundary';
import type {MoneyCommand} from '../../../src/data/money/contract';
import type {Connection, SecuritySnapshot} from '../../../src/features/security/data';
import type {LifeGrant} from '../../../src/features/security/queries';
import {connectionRestoreWindow} from '../../../src/features/security/connectionRevocation';
import {SecurityCentre} from '../../../src/features/security/SecurityCentre';
import {SafetyCheck} from '../../../src/features/security/SafetyCheck';
import {SettingsSearch, useSettingsIndex} from '../../../src/features/settings/v8/SettingsSearch';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

const {rpc, from, moneyCommand} = vi.hoisted(() => ({rpc: vi.fn(), from: vi.fn(), moneyCommand: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc, from})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/data/money', async original => ({...await original<typeof import('../../../src/data/money')>(),
  getMoneyApi: () => ({mode: 'live', command: moneyCommand})}));
vi.mock('../../../src/flags', () => ({isFlagOn: (name: string) => ['v8Look', 'life'].includes(name)}));
vi.mock('../../../src/features/settings/v8/TutorConnector', async original => ({
  ...await original<typeof import('../../../src/features/settings/v8/TutorConnector')>(), TutorConnector: () => null,
}));
vi.mock('../../../src/features/security/TutorGrants', () => ({TutorGrants: () => null}));
vi.mock('../../../src/features/settings/v7/LifeIntegrations', () => ({LifeIntegrationGrants: () => null}));

const scope = 'life.context.read';
const owner = 'fixture-owner';
const undoWindowMs = 5_000;
const active: Connection = {id: 'first-client', label: 'First chat', scopes: [scope], state: 'active', lastUse: null};
const second: Connection = {...active, id: 'second-client', label: 'Second chat'};
const origin = 'https://catalogue.example.invalid';
const site: SiteAccessEntry = {origin, source: 'granted', level: 'read-only', duration: 'session',
  grant_id: 'test-grant', since: '2026-12-08T17:00:00Z', status: 'active'};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let cache: QueryClient;
let connections: Connection[];
let grants: LifeGrant[];
let sites: SiteAccessEntry[];
let expiry: string;
let stopped: boolean;
let policyGeneration: number;
let failedAction: 'resume' | 'revoke' | null;
let pendingGrantRead: Promise<void> | null;
let connectionReadCount: number;
let rejectSiteReads: boolean;

function reply(data: unknown, error: unknown = null) {
  const result = Promise.resolve({data, error});
  return Object.assign(result, {abortSignal: () => result});
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  notifyManager.setNotifyFunction(callback => {void act(callback);});
  publishAuth({id: owner});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  expiry = new Date(Date.now() + 30 * 60_000).toISOString();
  connections = [{...active}];
  grants = [{id: 'first-grant', scope, client_id: active.id, expires_at: expiry}];
  sites = [{...site}];
  stopped = false;
  policyGeneration = 1;
  failedAction = null;
  pendingGrantRead = null;
  connectionReadCount = 0;
  rejectSiteReads = false;
  moneyCommand.mockReset().mockImplementation(async (command: MoneyCommand) => ({status: 'applied', operationId: command.operationId}));
  rpc.mockImplementation((name: string, args: Record<string, unknown>) => {
    if (name === 'life_security_overview') return reply({connections, stopped, sessions: [],
      phones: [{id: 'device', label: 'Fixture phone', reachable: true, createdAt: expiry, revokedAt: null}]} satisfies SecuritySnapshot);
    if (name === 'lemma_export_page') return reply({rows: [], nextCursor: null});
    if (name === 'life_site_access_list') return rejectSiteReads ? reply(null, Error('offline')) : reply({sites});
    if (name === 'life_site_access_revoke') {
      expect(args.p_target).toEqual({kind: 'grant', grant_id: site.grant_id});
      sites = [];
      return reply({operation_id: 'fixture-revocation', status: 'revoked'});
    }
    if (name === 'life_security_stop') {
      stopped = true;
      policyGeneration += 1;
      grants = [];
      connections = connections.map(client => ({...client, scopes: []}));
      return reply({generation: policyGeneration});
    }
    if (name !== 'life_security_connection') throw new Error(`Unexpected RPC ${name}`);
    if (args.p_action === failedAction) return reply(null, Error('offline'));
    const client = connections.find(row => row.id === args.p_client)!;
    if (!client || client.state === 'revoked') return reply(null, Error('Reconnect first'));
    if (args.p_action !== 'revoke' && args.p_action !== 'resume') throw new Error(`Unexpected action ${args.p_action}`);
    const state = args.p_action === 'revoke' ? 'revoked' : 'active';
    if (state === 'revoked') grants = grants.filter(grant => grant.client_id !== client.id);
    const scopes = state === 'active' ? grants.filter(grant => grant.client_id === client.id && Date.parse(grant.expires_at) > Date.now())
      .map(grant => grant.scope) : [];
    connections = connections.map(row => row.id === client.id ? {...row, state, scopes} : row);
    return reply(true);
  });
  from.mockImplementation((table: string) => {
    const filters = new Map<string, unknown>();
    let offset = 0, limit = 1000;
    const query = {
      eq: (column: string, value: unknown) => {filters.set(column, value); return query;},
      range: (first: number, last: number) => {offset = first; limit = last - first + 1; return query;},
      gt: (column: string, value: string) => {filters.set(column, value); return query;},
      select: () => query, is: () => query, lte: () => query, order: () => query,
      maybeSingle: () => reply({enabled: !stopped, generation: policyGeneration}),
      abortSignal: () => query,
      get then() {const request = result(); return request.then.bind(request);},
    };
    const result = () => {
      if (table !== 'life_grants') throw new Error(`Unexpected table ${table}`);
      if (filters.get('user_id') !== owner) return reply([]);
      expect(filters.get('generation')).toBe(policyGeneration);
      const rows = grants.filter(grant => (!filters.has('client_id') || grant.client_id === filters.get('client_id')) &&
        Date.parse(grant.expires_at) > Date.parse(String(filters.get('expires_at')))).slice(offset, offset + limit);
      if (!filters.has('client_id')) return reply(rows);
      connectionReadCount += 1;
      return pendingGrantRead?.then(() => reply(rows)) ?? reply(rows);
    };
    return query;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  notifyManager.setNotifyFunction(callback => callback());
  cache.clear();
  host.remove();
  localStorage.clear();
  publishAuth(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(view: string, child: ReactNode = <SecurityCentre/>) {
  return act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[`/settings?section=security&view=${view}`]}>{child}</MemoryRouter>
  </QueryClientProvider>));
}

const button = (name: string, container: ParentNode = host) => [...container.querySelectorAll('button')].find(row =>
  (row.getAttribute('aria-label') ?? row.textContent) === name);
const actions = () => rpc.mock.calls.filter(([name]) => name === 'life_security_connection').map(([, args]) => [args.p_client, args.p_action]);
const waitFor = (assertion: () => void) => vi.waitFor(async () => {await act(async () => {}); assertion();});

test('Security displays live expiry and Undo cancels revocation before sending any command', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  const details = host.querySelector('.consent-details')!;
  expect([...details.querySelectorAll('dt')].map(row => row.textContent)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  expect(details.querySelector('time')?.dateTime).toBe(expiry);

  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(button('Revoking First chat…')?.disabled).toBe(true);
  expect(details.querySelector('time')?.dateTime).toBe(expiry);
  expect(connections[0]).toMatchObject({state: 'active', scopes: [scope]});
  expect(actions()).toEqual([]);
  expect(connectionReadCount).toBe(0);
  expect(button('Undo')).toBeDefined();
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs - 1);});
  await act(async () => button('Undo')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([]);
  expect(connectionReadCount).toBe(0);
  expect(host.querySelector('dialog')).toBeNull();
  expect(button('Revoke First chat')?.disabled).toBe(false);
  expect(grants[0].expires_at).toBe(expiry);
});

function SettingsNavigation() {
  const [params] = useSearchParams();
  return <>
    <Link to="/settings?section=security&view=devices">Open Devices</Link>
    <Link to="/settings?section=appearance">Open Appearance</Link>
    {params.get('section') === 'security' ? <SecurityCentre/> : <h1>Appearance settings</h1>}
  </>;
}

test.each(['Open Devices', 'Open Appearance'] as const)('navigation through %s sends the pending revoke immediately', async destination => {
  await mount('connections', <SnackbarProvider><SettingsNavigation/></SnackbarProvider>);
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(actions()).toEqual([]);
  const link = [...host.querySelectorAll('a')].find(row => row.textContent === destination)!;
  await act(async () => link.click());
  expect(actions()).toEqual([[active.id, 'revoke']]);
  expect(connectionReadCount).toBe(1);
  expect(connections[0].state).toBe('revoked');
  expect(button('Undo')).toBeUndefined();
  expect(host.querySelector('dialog')).toBeNull();
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([[active.id, 'revoke']]);
});

test('connections are really revoked when the Undo window expires, including concurrent requests', async () => {
  connections.push({...second});
  grants.push({id: 'second-grant', scope, client_id: second.id, expires_at: expiry});
  await mount('connections');
  await waitFor(() => expect(button('Revoke Second chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => {
    button('Revoke First chat')!.click();
    button('Revoke Second chat')!.click();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(connections.map(row => row.state)).toEqual(['active', 'active']);
  expect(actions()).toEqual([]);
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs - 1);});
  expect(actions()).toEqual([]);
  await act(async () => {await vi.advanceTimersByTimeAsync(1);});
  expect(connections.map(row => row.state)).toEqual(['revoked', 'revoked']);
  expect(grants).toEqual([]);
  expect(actions()).toEqual([[active.id, 'revoke'], [second.id, 'revoke']]);
  expect(connectionReadCount).toBe(2);
  expect(button('Undo')).toBeUndefined();
});

test('a row can still cancel its pending revocation when another snackbar is shown', async () => {
  connections.push({...second});
  grants.push({id: 'second-grant', scope, client_id: second.id, expires_at: expiry});
  await mount('connections');
  await waitFor(() => expect(button('Revoke Second chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => {
    button('Revoke First chat')!.click();
    button('Revoke Second chat')!.click();
  });
  await act(async () => button('Undo revoke First chat')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([[second.id, 'revoke']]);
  expect(connections.map(row => row.state)).toEqual(['active', 'revoked']);
});

test('a previously suspended connection can resume through the same explicit permission review', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  await mount('connections');
  await waitFor(() => expect(button('Resume First chat')).toBeDefined());
  await act(async () => button('Resume First chat')!.click());
  expect(actions()).toEqual([]);
  const review = host.querySelector('dialog')!;
  expect(review.textContent).toContain('This is a new decision to resume a suspended connection');
  expect(review.querySelector('time')?.dateTime).toBe(expiry);
  expect([...review.querySelectorAll('dt')].map(row => row.textContent)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  await act(async () => button('Restore existing access')!.click());
  expect(actions()).toEqual([[active.id, 'resume']]);
  expect(connections[0].state).toBe('active');
  expect(grants[0].expires_at).toBe(expiry);
  expect(localStorage.getItem(`lemma.security.pending-revocation.${owner}:${active.id}`)).toBeNull();
});

test('dismissing or timing out an existing suspension review does not create a revocation', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  await mount('connections');
  await waitFor(() => expect(button('Resume First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Resume First chat')!.click());
  await act(async () => button('Keep access stopped')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs + 10);});
  expect(actions()).toEqual([]);
  expect(connections[0].state).toBe('suspended');
  await act(async () => button('Resume First chat')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionRestoreWindow + 10);});
  expect(host.querySelector('dialog')).toBeNull();
  expect(actions()).toEqual([]);
  expect(connections[0].state).toBe('suspended');
});

test('resuming an expired suspension creates no replacement grant or extended expiry', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  grants = [];
  await mount('connections');
  await waitFor(() => expect(button('Resume First chat')).toBeDefined());
  await act(async () => button('Resume First chat')!.click());
  expect(host.querySelector('dialog')?.textContent).toContain('No unexpired permissions');
  await act(async () => button('Restore existing access')!.click());
  expect(actions()).toEqual([[active.id, 'resume']]);
  expect(grants).toEqual([]);
});

test('a new grant issued after opening Resume requires another review', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  await mount('connections');
  await waitFor(() => expect(button('Resume First chat')).toBeDefined());
  await act(async () => button('Resume First chat')!.click());
  grants.push({...grants[0], id: 'new-grant', scope: 'life.propose'});
  await act(async () => button('Restore existing access')!.click());
  expect(actions()).toEqual([]);
  expect(connections[0].state).toBe('suspended');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not restore access');
});

test('hiding or leaving the browser page sends a queued revoke only once', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(actions()).toEqual([]);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(actions()).toEqual([[active.id, 'revoke']]);
  expect(connectionReadCount).toBe(1);
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([[active.id, 'revoke']]);
  expect(button('Undo')).toBeUndefined();
});

test('a pagehide event flushes a queued revoke even before the visibility event', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(actions()).toEqual([]);
  await act(async () => {window.dispatchEvent(new Event('pagehide'));});
  expect(actions()).toEqual([[active.id, 'revoke']]);
  expect(connectionReadCount).toBe(1);
});

test.each([
  {label: 'grant identity', change() {grants = [{...grants[0], id: 'replacement-grant'}];}},
  {label: 'grant membership', change() {grants = [];}},
  {label: 'scope', change() {grants = [{...grants[0], scope: 'life.items.read'}];}},
  {label: 'expiry', change() {grants = [{...grants[0], expires_at: new Date(Date.now() + 60_000).toISOString()}];}},
  {label: 'policy generation', change() {policyGeneration += 1;}},
  {label: 'connection state', change() {connections = [{...active, state: 'suspended', scopes: []}];}},
])('the fresh read drops a pending revoke when its $label changes', async ({change}) => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  change();
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs + 10);});
  expect(connectionReadCount).toBe(1);
  expect(actions()).toEqual([]);
  expect(button('Undo')).toBeUndefined();
  expect(button('Revoking First chat…')).toBeUndefined();
});

test('revocation reads the current grants inside the connection write lock', async () => {
  let acquireLock!: () => void;
  const lockAvailable = new Promise<void>(resolve => {acquireLock = resolve;});
  const request = vi.fn(async (_name: string, work: () => Promise<unknown>) => {
    await lockAvailable;
    return work();
  });
  const original = Object.getOwnPropertyDescriptor(navigator, 'locks');
  Object.defineProperty(navigator, 'locks', {configurable: true, value: {request}});
  try {
    await mount('connections');
    await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
    vi.useFakeTimers();
    await act(async () => button('Revoke First chat')!.click());
    await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
    expect(request).toHaveBeenCalledTimes(1);
    expect(connectionReadCount).toBe(0);
    grants = [{...grants[0], id: 'new-authorization'}];
    await act(async () => acquireLock());
    expect(connectionReadCount).toBe(1);
    expect(actions()).toEqual([]);
  } finally {
    await act(async () => acquireLock());
    if (original) Object.defineProperty(navigator, 'locks', original);
    else Reflect.deleteProperty(navigator, 'locks');
  }
});

test('Undo leaves an independently suspended connection suspended without issuing a resume', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  connections = [{...active, state: 'suspended', scopes: []}];
  await act(async () => button('Undo')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([]);
  expect(connections[0].state).toBe('suspended');
});

test('pending work is dropped when switching owners during the Undo window', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  await act(async () => publishAuth({id: 'other-owner'}));
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(connectionReadCount).toBe(0);
  expect(actions()).toEqual([]);
  expect(button('Undo')).toBeUndefined();
});

test('switching owners during the fresh read prevents the terminal write', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  let releaseRead!: () => void;
  pendingGrantRead = new Promise<void>(resolve => {releaseRead = resolve;});
  await act(async () => button('Revoke First chat')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(connectionReadCount).toBe(1);
  expect(actions()).toEqual([]);
  await act(async () => publishAuth({id: 'other-owner'}));
  await act(async () => releaseRead());
  expect(actions()).toEqual([]);
  expect(connections[0].state).toBe('active');
});

test('previously suspended connections can be revoked with the same Undo window', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(actions()).toEqual([]);
  expect(button('Resume First chat')?.disabled).toBe(true);
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([[active.id, 'revoke']]);
  expect(connections[0].state).toBe('revoked');
});

test('an old stored revocation intent does not send a new command when Security opens', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  localStorage.setItem(`lemma.security.pending-revocation.${owner}:${active.id}`, JSON.stringify({
    operation: 'old-fixture', client: active.id, policyGeneration: 1, grantIds: ['first-grant'], finishAt: Date.now() - 1,
  }));
  await mount('connections');
  await waitFor(() => expect(button('Resume First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionRestoreWindow);});
  expect(connections[0].state).toBe('suspended');
  expect(actions()).toEqual([]);
});

test('a failed terminal command reports the error and lets the owner retry through a new Undo window', async () => {
  failedAction = 'revoke';
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(actions()).toEqual([]);
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([[active.id, 'revoke']]);
  expect(connections[0].state).toBe('active');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not revoke access');
  expect(button('Undo')).toBeUndefined();
  failedAction = null;
  await act(async () => button('Revoke First chat')!.click());
  expect(actions()).toEqual([[active.id, 'revoke']]);
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(connections[0].state).toBe('revoked');
  expect(actions()).toEqual([[active.id, 'revoke'], [active.id, 'revoke']]);
});

test('confirmed Revoke all includes the existing Life Stop RPC and clears the individual Undo', async () => {
  const label = 'Revoke all Life, Tutor and Money grants';
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(button('Undo revoke First chat')).toBeDefined();
  await act(async () => button(label)!.click());
  expect(rpc.mock.calls.some(([name]) => name === 'life_security_stop')).toBe(false);
  await act(async () => {
    button(label, host.querySelector('dialog')!)!.click();
    await vi.dynamicImportSettled();
  });
  expect(rpc.mock.calls.filter(([name]) => name === 'life_security_stop')).toEqual([['life_security_stop', {p_expected_owner: owner}]]);
  expect(grants).toEqual([]);
  expect(button('Undo')).toBeUndefined();
  expect(button('Undo revoke First chat')).toBeUndefined();
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs);});
  expect(actions()).toEqual([]);
  await waitFor(() => {
    expect(moneyCommand).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({resource: 'money_grants', operation: 'revoke_all'}));
    expect(host.textContent).toContain('No active Life chat grants');
    expect(host.querySelector('dialog')).toBeNull();
  });
});

test('web site access shows the common disclosure with only its exact revocation action', async () => {
  await mount('sites');
  await waitFor(() => expect(button(`Revoke ${origin}`)).toBeDefined());
  expect([...host.querySelectorAll('.consent-details dt')].map(row => row.textContent)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  expect([...host.querySelectorAll('button')].map(row => row.textContent)).toEqual(['Revoke']);
  expect(host.querySelector('a, [role="switch"], select, input')).toBeNull();
  vi.useFakeTimers();
  await act(async () => button(`Revoke ${origin}`)!.click());
  expect(button(`Undo revoke ${origin}`)).toBeDefined();
  expect(rpc.mock.calls.some(([name]) => name === 'life_site_access_revoke')).toBe(false);
  await act(async () => {await vi.advanceTimersByTimeAsync(undoWindowMs + 10);});
  expect(host.textContent).toContain('No sites have AI access');
  expect(rpc.mock.calls.filter(([name]) => name !== 'life_security_overview' && name !== 'life_site_access_list')).toEqual([
    ['life_site_access_revoke', {p_expected_owner: owner, p_from: 'web', p_target: {kind: 'grant', grant_id: site.grant_id}}],
  ]);
  expect(button('Undo')).toBeUndefined();
});

test('Safety check reads the real Security queries and their independent error states', async () => {
  rejectSiteReads = true;
  localStorage.setItem(`lemma.money.amount-passkey.v1.${owner}`, JSON.stringify({kind: 'passkey', id: 'fixture', key: 'fixture', alg: -7}));
  await mount('', <SafetyCheck/>);
  await waitFor(() => {
    expect(host.textContent).toContain('1 active connection');
    expect(host.textContent).toContain('Could not check status');
    expect(host.textContent).toContain('1 registered phone');
    expect(host.textContent).toContain('Passkey set up');
  });
  expect([...host.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual([
    '/settings?section=security&view=connections', '/settings?section=security&view=sites',
    '/settings?section=security&view=devices', '/settings?section=security&view=passkeys',
  ]);
});

function phoneOnlyInventory() {
  rejectSiteReads = true;
  const nativePromise = vi.fn(async () => ({ok: true, owner_id: owner, sites: []}));
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: [{name: 'siteAccessList', rtype: 'promise'}]}],
  });
  return nativePromise;
}

test('Safety check marks the site inventory incomplete when only the Android phone answers', async () => {
  const nativePromise = phoneOnlyInventory();
  await mount('', <SafetyCheck/>);
  const sitesLink = host.querySelector('a[href$="view=sites"]');
  await waitFor(() => expect(sitesLink?.textContent).toContain('Other devices unavailable'));
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'siteAccessList', {expected_owner: owner});
});

test('Settings search marks the site inventory incomplete when only the Android phone answers', async () => {
  const nativePromise = phoneOnlyInventory();
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), {matches: false}));
  function Search() {
    const input = useRef<HTMLInputElement>(null);
    const {rows} = useSettingsIndex(undefined, undefined, false, true, true,
      {preference: undefined, showNativeSettings: false});
    return <SettingsSearch rows={rows} query="Sites Claude may use" onChange={() => {}} focusRequested={false} inputRef={input}/>;
  }
  await mount('', <Search/>);
  await waitFor(() => expect(host.querySelector('a[href$="setting=site-access"]')?.textContent)
    .toContain('Other devices unavailable'));
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'siteAccessList', {expected_owner: owner});
});
