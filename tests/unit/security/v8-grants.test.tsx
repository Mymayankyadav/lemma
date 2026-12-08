import {act, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Link, MemoryRouter, useSearchParams} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import type {SiteAccessEntry} from '../../../src/contracts';
import {publishAuth} from '../../../src/data/authBoundary';
import type {MoneyCommand} from '../../../src/data/money/contract';
import type {Connection, SecuritySnapshot} from '../../../src/features/security/data';
import type {LifeGrant} from '../../../src/features/security/queries';
import {connectionRestoreWindow, connectionUndoWindow} from '../../../src/features/security/connectionRevocation';
import {bootConnectionRevocations} from '../../../src/features/security/revocationRecovery';
import {SecurityCentre} from '../../../src/features/security/SecurityCentre';
import {SafetyCheck} from '../../../src/features/security/SafetyCheck';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

const {rpc, from, moneyCommand} = vi.hoisted(() => ({rpc: vi.fn(), from: vi.fn(), moneyCommand: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc, from})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/data/money', async original => ({...await original<typeof import('../../../src/data/money')>(),
  getMoneyApi: () => ({mode: 'live', command: moneyCommand})}));
vi.mock('../../../src/flags', () => ({isFlagOn: (name: string) => ['v8Look', 'life'].includes(name)}));
vi.mock('../../../src/features/settings/v8/TutorConnector', () => ({TutorConnector: () => null}));
vi.mock('../../../src/features/security/TutorGrants', () => ({TutorGrants: () => null}));
vi.mock('../../../src/features/settings/v7/LifeIntegrations', () => ({LifeIntegrationGrants: () => null}));

const scope = 'life.context.read';
const owner = 'fixture-owner';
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
let failedAction: string | null;
let lostSuspensionReply: boolean;
let rejectSiteReads: boolean;

function reply(data: unknown, error: unknown = null) {
  const result = Promise.resolve({data, error});
  return Object.assign(result, {abortSignal: () => result});
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth({id: owner});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  expiry = new Date(Date.now() + 30 * 60_000).toISOString();
  connections = [{...active}];
  grants = [{id: 'first-grant', scope, client_id: active.id, expires_at: expiry}];
  sites = [{...site}];
  stopped = false;
  failedAction = null;
  lostSuspensionReply = false;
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
      grants = [];
      connections = connections.map(client => ({...client, scopes: []}));
      return reply({generation: 2});
    }
    if (name !== 'life_security_connection') throw new Error(`Unexpected RPC ${name}`);
    if (args.p_action === failedAction) return reply(null, Error('offline'));
    const client = connections.find(row => row.id === args.p_client)!;
    if (!client || client.state === 'revoked') return reply(null, Error('Reconnect first'));
    const state = args.p_action === 'revoke' ? 'revoked' : args.p_action === 'suspend' ? 'suspended' : 'active';
    if (state === 'revoked') grants = grants.filter(grant => grant.client_id !== client.id);
    connections = connections.map(row => row.id === client.id ? {...row, state, scopes: state === 'active' ? [scope] : []} : row);
    if (state === 'suspended' && lostSuspensionReply) return reply(null, Error('response lost'));
    return reply(true);
  });
  from.mockImplementation((table: string) => {
    const filters = new Map<string, unknown>();
    const query = {
      eq: (column: string, value: unknown) => {filters.set(column, value); return query;},
      select: () => query, is: () => query, lte: () => query, gt: () => query, order: () => query,
      maybeSingle: () => reply({enabled: !stopped, generation: stopped ? 2 : 1}),
      abortSignal: () => query,
      get then() {const request = result(); return request.then.bind(request);},
    };
    const result = () => {
      if (table !== 'life_grants') throw new Error(`Unexpected table ${table}`);
      expect(filters.get('user_id')).toBe(owner);
      expect(filters.get('generation')).toBe(1);
      return reply(grants.filter(grant => !filters.has('client_id') || grant.client_id === filters.get('client_id')));
    };
    return query;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  localStorage.clear();
  publishAuth(null);
  vi.useRealTimers();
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

test('Security displays live expiry and Undo requires fresh explicit consent to restore the connection', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  const details = host.querySelector('.consent-details')!;
  expect([...details.querySelectorAll('dt')].map(row => row.textContent)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  expect(details.querySelector('time')?.dateTime).toBe(expiry);

  await act(async () => button('Revoke First chat')!.click());
  expect(connections[0]).toMatchObject({state: 'suspended', scopes: []});
  expect(actions()).toEqual([[active.id, 'suspend']]);
  expect(button('Undo')).toBeDefined();
  await act(async () => button('Undo')!.click());
  expect(actions()).toEqual([[active.id, 'suspend']]);
  const review = host.querySelector('dialog')!;
  expect(review.textContent).toContain('This is a new decision to resume this connection');
  expect([...review.querySelectorAll('dt')].map(row => row.textContent)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  expect(review.querySelector('time')?.dateTime).toBe(expiry);
  await act(async () => button('Restore existing access')!.click());
  await waitFor(() => expect(connections[0]).toMatchObject({state: 'active', scopes: [scope]}));
  expect(grants[0].expires_at).toBe(expiry);
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'resume']]);
});

function SettingsNavigation() {
  const [params] = useSearchParams();
  return <>
    <Link to="/settings?section=security&view=devices">Open Devices</Link>
    <Link to="/settings?section=appearance">Open Appearance</Link>
    {params.get('section') === 'security' ? <SecurityCentre/> : <h1>Appearance settings</h1>}
  </>;
}

test.each(['Open Devices', 'Open Appearance'] as const)('Undo opens a protected fresh review after %s', async destination => {
  await mount('connections', <SnackbarProvider><SettingsNavigation/></SnackbarProvider>);
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  await act(async () => button('Revoke First chat')!.click());
  expect(connections[0].state).toBe('suspended');
  const link = [...host.querySelectorAll('a')].find(row => row.textContent === destination)!;
  await act(async () => link.click());
  await waitFor(() => expect(host.textContent).toContain(destination === 'Open Devices' ? 'Registered phones' : 'Appearance settings'));
  expect(host.querySelector('dialog')).toBeNull();

  await act(async () => button('Undo')!.click());
  await waitFor(() => expect(host.querySelector('dialog')?.textContent).toContain('Restore connection access?'));
  expect(actions()).toEqual([[active.id, 'suspend']]);
  expect(host.textContent).toContain('Active Life chat grants');
  expect(host.textContent).not.toContain('Appearance settings');
  await act(async () => button('Restore existing access')!.click());
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'resume']]);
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
  expect(connections.map(row => row.state)).toEqual(['suspended', 'suspended']);
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 10);});
  expect(connections.map(row => row.state)).toEqual(['revoked', 'revoked']);
  expect(grants).toEqual([]);
  expect(actions()).toEqual([[active.id, 'suspend'], [second.id, 'suspend'], [active.id, 'revoke'], [second.id, 'revoke']]);
  expect(button('Undo')).toBeUndefined();
});

test('a previously suspended connection can resume through the same explicit permission review', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  await mount('connections');
  await waitFor(() => expect(button('Resume First chat')).toBeDefined());
  await act(async () => button('Resume First chat')!.click());
  expect(actions()).toEqual([]);
  const review = host.querySelector('dialog')!;
  expect(review.textContent).toContain('Closing this review leaves the connection suspended');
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
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 10);});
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

test('failed suspension reports an error without claiming revocation or offering Undo', async () => {
  failedAction = 'suspend';
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  await act(async () => button('Revoke First chat')!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not revoke access');
  expect(button('Undo')).toBeUndefined();
  expect(connections[0].state).toBe('active');
});

test('recovery honors a later acknowledged deadline recorded by another tab', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  const key = `lemma.security.pending-revocation.${owner}:${active.id}`;
  const journal = JSON.parse(localStorage.getItem(key)!);
  // The recovery tab has the original timer, while the originating tab has
  // acknowledged a slow suspension and extended the durable deadline.
  localStorage.setItem(key, JSON.stringify({...journal, finishAt: journal.finishAt + connectionUndoWindow}));
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 1);});
  expect(actions()).toEqual([[active.id, 'suspend']]);
  expect(connections[0].state).toBe('suspended');
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow);});
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'revoke']]);
  expect(connections[0].state).toBe('revoked');
});

test('a lost suspension response recovers restrictively without manufacturing an Undo acknowledgement', async () => {
  lostSuspensionReply = true;
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(connections[0].state).toBe('suspended');
  expect(button('Undo')).toBeUndefined();
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 10);});
  expect(connections[0].state).toBe('revoked');
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'revoke']]);
});

test('Undo cannot silently override an independent suspension with identical grants and policy generation', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  // Another owner device issues suspend. The existing RPC exposes no revision
  // or originating operation, so every observable field is unchanged.
  connections = connections.map(client => ({...client, state: 'suspended', scopes: []}));
  await act(async () => button('Undo')!.click());
  expect(actions()).toEqual([[active.id, 'suspend']]);
  expect(connections[0].state).toBe('suspended');
  expect(host.querySelector('dialog')?.textContent).toContain('Another device may have stopped it');
  await act(async () => button('Keep access stopped')!.click());
  await act(async () => {await vi.advanceTimersByTimeAsync(10);});
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'revoke']]);
  expect(connections[0].state).toBe('revoked');
});

test('normal app startup on Today finishes a durable revoke without mounting Security', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  const key = `lemma.security.pending-revocation.${owner}:${active.id}`;
  localStorage.setItem(key, JSON.stringify({operation: 'reload-fixture', client: active.id, policyGeneration: 1,
    grantIds: ['first-grant'], finishAt: Date.now() - 1}));
  window.history.replaceState(null, '', '/#/');
  const stop = bootConnectionRevocations();
  try {
    await waitFor(() => expect(connections[0].state).toBe('revoked'));
    expect(host.textContent).toBe('');
    expect(actions()).toEqual([[active.id, 'revoke']]);
    expect(localStorage.getItem(key)).toBeNull();
  } finally {stop();}
});

test('an abandoned restoration review expires with access stopped and a terminal revoke', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  await act(async () => button('Undo')!.click());
  expect(host.querySelector('dialog')).not.toBeNull();
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionRestoreWindow + 10);});
  expect(connections[0].state).toBe('revoked');
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'revoke']]);
  expect(host.querySelector('dialog')).toBeNull();
});

test('startup recovery fences owner changes and retries a suspended revoke when the owner returns', async () => {
  connections = [{...active, state: 'suspended', scopes: []}];
  const key = `lemma.security.pending-revocation.${owner}:${active.id}`;
  localStorage.setItem(key, JSON.stringify({operation: 'owner-fixture', client: active.id, policyGeneration: 1,
    grantIds: ['first-grant'], finishAt: Date.now() - 1}));
  publishAuth({id: 'other-owner'});
  const stop = bootConnectionRevocations();
  try {
    await act(async () => {});
    expect(actions()).toEqual([]);
    expect(localStorage.getItem(key)).not.toBeNull();
    publishAuth({id: owner});
    await waitFor(() => expect(connections[0].state).toBe('revoked'));
    expect(rpc.mock.calls.filter(([name]) => name === 'life_security_connection')[0][1].p_expected_owner).toBe(owner);
  } finally {stop();}
});

test('reopening Security recovers a pending hard revoke for the same owner without recreating Undo', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  expect(button('Undo')).toBeDefined();
  await act(async () => root.unmount());
  publishAuth({id: 'other-owner'});
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 10);});
  expect(connections[0].state).toBe('suspended');
  expect(actions()).toEqual([[active.id, 'suspend']]);

  publishAuth({id: owner});
  root = createRoot(host);
  await mount('connections');
  expect(button('Undo')).toBeUndefined();
  await act(async () => {await vi.advanceTimersByTimeAsync(10);});
  expect(connections[0].state).toBe('revoked');
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'revoke']]);
});

test('Undo cannot re-enable a connection when its grant set changed', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  grants = [{...grants[0], id: 'new-consent'}];
  await act(async () => button('Undo')!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not undo');
  expect(actions()).toEqual([[active.id, 'suspend']]);
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 10);});
  expect(actions()).toEqual([[active.id, 'suspend']]);
  expect(connections[0].state).toBe('suspended');
});

test('a failed finalization leaves access suspended and retries a real revoke', async () => {
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  vi.useFakeTimers();
  await act(async () => button('Revoke First chat')!.click());
  failedAction = 'revoke';
  await act(async () => {await vi.advanceTimersByTimeAsync(connectionUndoWindow + 10);});
  expect(connections[0].state).toBe('suspended');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not finish revoking');
  expect(button('Undo')).toBeUndefined();
  failedAction = null;
  await act(async () => button('Revoke First chat')!.click());
  await act(async () => button('Confirm revoke')!.click());
  expect(connections[0].state).toBe('revoked');
  expect(actions()).toEqual([[active.id, 'suspend'], [active.id, 'revoke'], [active.id, 'revoke']]);
});

test('Revoke all includes the existing Life Stop RPC', async () => {
  const label = 'Revoke all Life, Tutor and Money grants';
  await mount('connections');
  await waitFor(() => expect(button('Revoke First chat')).toBeDefined());
  await act(async () => button(label)!.click());
  expect(rpc.mock.calls.some(([name]) => name === 'life_security_stop')).toBe(false);
  await act(async () => button(label, host.querySelector('dialog')!)!.click());
  expect(rpc.mock.calls.filter(([name]) => name === 'life_security_stop')).toEqual([['life_security_stop', {p_expected_owner: owner}]]);
  expect(grants).toEqual([]);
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
  await act(async () => button(`Revoke ${origin}`)!.click());
  await act(async () => button('Confirm revoke')!.click());
  await waitFor(() => expect(host.textContent).toContain('No sites have AI access'));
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
