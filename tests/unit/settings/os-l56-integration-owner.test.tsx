import {onlineManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {CaptureTokens} from '../../../src/features/settings/v7/CaptureTokens';
import LifeIntegrations, {LifeIntegrationGrants} from '../../../src/features/settings/v7/LifeIntegrations';
import {captureTokenQueryKey} from '../../../src/features/settings/v8/captureTokenMetadata';
import {confirmOwnerGmailConnection, rememberOwnerGmailConfirmation} from '../../../src/features/settings/v8/ownerIntegrations';
import {captureSettingsOwner, settingsOwnerClient} from '../../../src/features/settings/v8/settingsOwnerWrite';
import {TutorConnector} from '../../../src/features/settings/v8/TutorConnector';
import {SnackbarProvider} from '../../../src/ui/v8';

const {getSession, rpc, from, open, addListener} = vi.hoisted(() => ({
  getSession: vi.fn(), rpc: vi.fn(), from: vi.fn(), open: vi.fn(), addListener: vi.fn(),
}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://owner-fixture.example.invalid', supabasePublishableKey: 'fixture-publishable-key'}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({auth: {getSession}, rpc, from})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live', getDemoProfile: () => 'default'}));
vi.mock('../../../src/flags', () => ({isFlagOn: (name: string) => name === 'v8Look' || name === 'life'}));
vi.mock('../../../src/data/hooks', () => ({useSettings: () => ({data: {connectorUrl: 'https://lemma.example.invalid/mcp/old'}})}));
vi.mock('../../../src/platform/native', () => ({isNative: () => true}));
vi.mock('@capacitor/browser', () => ({Browser: {open, addListener}}));

const ownerA = '11111111-1111-4111-8111-111111111111';
const ownerB = '22222222-2222-4222-8222-222222222222';
const idA = '33333333-3333-4333-8333-333333333333';
const idB = '44444444-4444-4444-8444-444444444444';
const fixtureCaptureDevice = {id: 'device-fixture', label: 'Fixture device',
  expires_at: '2080-01-02T00:00:00Z', revoked_at: null, last_used_at: null};
const storageKey = 'sb-owner-fixture-auth-token';
const jwt = (owner: string, sessionId: string) => `e30.${btoa(JSON.stringify({sub: owner, session_id: sessionId}))}.fixture`;
function login(owner: string, sessionId: string) {
  const session = {user: {id: owner}, access_token: jwt(owner, sessionId)};
  localStorage.setItem(storageKey, JSON.stringify(session));
  getSession.mockResolvedValue({data: {session}, error: null});
  publishAuth({id: owner});
}

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let wasOnline: boolean;
const send = vi.fn<typeof fetch>();

function mockCaptureMetadata(read: (owner: string, signal: AbortSignal) => Promise<{error: null; data: (typeof fixtureCaptureDevice)[]}>) {
  from.mockImplementation((table: string) => {
    if (table !== 'life_capture_tokens') throw new Error(`Unexpected unbound query ${table}`);
    let owner: string;
    const list = {
      select(columns: string) {
        expect(columns).toBe('id,label,expires_at,revoked_at,last_used_at');
        return list;
      },
      eq(column: string, id: string) {
        expect(column).toBe('user_id');
        owner = id;
        return list;
      },
      order: () => list,
      range: () => ({abortSignal: (signal: AbortSignal) => read(owner, signal)}),
    };
    return list;
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', send);
  send.mockReset().mockImplementation(async () => Response.json({status: 'ready'}));
  localStorage.clear();sessionStorage.clear();
  wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(true);
  login(ownerA, idA);
  rpc.mockImplementation(async (name: string) => {
    if (name !== 'life_sync_status') throw new Error(`Unexpected unbound RPC ${name}`);
    return {data: [{provider: 'gmail', status: 'needs_auth', config: {}, syncedAt: null},
      {provider: 'github', status: 'ready', config: {login: 'private-source'}, syncedAt: null}], error: null};
  });
  mockCaptureMetadata(async owner => ({error: null, data: owner === ownerA ? [fixtureCaptureDevice] : []}));
  addListener.mockResolvedValue({remove: vi.fn()});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();host.remove();localStorage.clear();sessionStorage.clear();
  publishAuth(null);onlineManager.setOnline(wasOnline);
  vi.unstubAllGlobals();
});

function mount(component: ReactNode, to = '/settings?section=integrations&provider=gmail&consent=1') {
  return act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={[to]}>
    <SnackbarProvider>{component}</SnackbarProvider>
  </MemoryRouter></QueryClientProvider>));
}

const button = (name: string) => [...document.querySelectorAll('button')].find(row => (row.getAttribute('aria-label') ?? row.textContent) === name);
const until = (assertion: () => void) => vi.waitFor(async () => {
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
  assertion();
});

test('queued v8 token creation, token revoke, connector rotation and Gmail connect cannot resume for a different owner', async () => {
  await mount(<><CaptureTokens/><TutorConnector/><LifeIntegrations/></>);
  await until(() => {
    expect(button('Revoke Fixture device')).toBeDefined();
    expect(button('Allow read-only')).toBeDefined();
  });
  await act(async () => {
    onlineManager.setOnline(false);
    const device = host.querySelector<HTMLInputElement>('#capture-device')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(device, 'Owner A device');
    device.dispatchEvent(new Event('input', {bubbles: true}));
    button('Replace address')!.click();
  });
  // The modal title button and its launcher share visible copy.
  const replace = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(button => button.textContent === 'Replace address')!;
  await act(async () => {
    button('Create token')!.click();
    button('Revoke Fixture device')!.click();
    button('Allow read-only')!.click();
    replace.click();
  });
  const pending = cache.getMutationCache().getAll();
  expect(pending).toHaveLength(4);
  expect(pending.every(mutation => mutation.state.isPaused)).toBe(true);

  await act(async () => login(ownerB, idB));
  await act(async () => {
    onlineManager.setOnline(true);
    await cache.resumePausedMutations();
  });
  await until(() => expect(pending.every(mutation => mutation.state.status === 'error')).toBe(true));
  expect(getSession).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(rpc.mock.calls.every(([name]) => name === 'life_sync_status')).toBe(true);
  expect(host.querySelector('#capture-token-value')).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

test('capture metadata reads use their original owner and discard an in-flight response after switching accounts', async () => {
  const previous = captureTokenQueryKey(captureSettingsOwner());
  let finishOld!: (value: {error: null; data: (typeof fixtureCaptureDevice)[]}) => void;
  const pending = new Promise<{error: null; data: (typeof fixtureCaptureDevice)[]}>(resolve => {finishOld = resolve;});
  const nextDevice = {...fixtureCaptureDevice, id: 'device-b', label: 'Owner B capture device'};
  const unexpected = {...nextDevice, token: 'not-display-metadata'};
  const read = vi.fn(async (owner: string, _signal: AbortSignal) => owner === ownerA ? pending : {error: null, data: [unexpected]});
  mockCaptureMetadata(read);
  await mount(<CaptureTokens/>);
  await until(() => expect(read).toHaveBeenNthCalledWith(1, ownerA, expect.any(AbortSignal)));
  await act(async () => login(ownerB, idB));
  await until(() => {
    expect(read).toHaveBeenNthCalledWith(2, ownerB, expect.any(AbortSignal));
    expect(button('Revoke Owner B capture device')).toBeDefined();
  });
  await act(async () => {finishOld({error: null, data: [fixtureCaptureDevice]}); await pending;});
  expect(read.mock.calls[0][1].aborted).toBe(true);
  expect(cache.getQueryData(previous)).toBeUndefined();
  expect(cache.getQueryData(captureTokenQueryKey(captureSettingsOwner()))).toEqual({pages: [[nextDevice]], pageParams: [0]});
  expect(host.textContent).not.toContain(fixtureCaptureDevice.label);
  expect(host.innerHTML).not.toContain(unexpected.token);
});

test('Gmail sends its original verified bearer and never opens Google after an in-flight owner switch', async () => {
  let respond: (value: Response) => void = () => {};
  send.mockImplementation(() => new Promise(resolve => {respond = resolve;}));
  await mount(<LifeIntegrations/>);
  await until(() => expect(button('Allow read-only')).toBeDefined());
  await act(async () => button('Allow read-only')!.click());
  await until(() => expect(send).toHaveBeenCalledOnce());
  const [url, init] = send.mock.calls[0];
  expect(String(url)).toContain('/functions/v1/life-sync');
  expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${jwt(ownerA, idA)}`);
  expect(JSON.parse(String(init?.body))).toEqual({action: 'connect', provider: 'gmail', config: {}, native: true});

  await act(async () => {
    login(ownerB, idB);
    respond(Response.json({authorize: 'https://accounts.google.com/o/oauth2/v2/auth', confirmation: 'fixture-proof'}));
  });
  const [mutation] = cache.getMutationCache().getAll();
  await until(() => expect(mutation.state.status).toBe('error'));
  expect(addListener).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledOnce();
});

test('Gmail proof confirmation survives navigation in its original session and is inaccessible to another login', async () => {
  const started = await settingsOwnerClient(captureSettingsOwner());
  rememberOwnerGmailConfirmation(started, 'fixture-proof');
  login(ownerB, idB);
  await expect(confirmOwnerGmailConnection(captureSettingsOwner())).rejects.toThrow('signed-in session that started');
  login(ownerA, idB);
  await expect(confirmOwnerGmailConnection(captureSettingsOwner())).rejects.toThrow('signed-in session that started');
  expect(send).not.toHaveBeenCalled();

  login(ownerA, idA);
  await confirmOwnerGmailConnection(captureSettingsOwner());
  expect(send).toHaveBeenCalledOnce();
  const [, init] = send.mock.calls[0];
  expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${jwt(ownerA, idA)}`);
  expect(JSON.parse(String(init?.body))).toEqual({action: 'confirm', provider: 'gmail', proof: 'fixture-proof'});
});

test('Security uses the captured account when a public-source revoke is in flight', async () => {
  let respond: (value: Response) => void = () => {};
  send.mockImplementation(() => new Promise(resolve => {respond = resolve;}));
  await mount(<LifeIntegrationGrants/>);
  await until(() => expect(button('Stop following GitHub')).toBeDefined());
  await act(async () => button('Stop following GitHub')!.click());
  await until(() => expect(send).toHaveBeenCalledOnce());
  const [, init] = send.mock.calls[0];
  expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${jwt(ownerA, idA)}`);
  expect(JSON.parse(String(init?.body))).toMatchObject({action: 'disconnect', provider: 'github'});
  await act(async () => {
    login(ownerB, idB);
    respond(Response.json({status: 'disconnected'}));
  });
  expect(button('Undo')).toBeUndefined();
  expect(send).toHaveBeenCalledOnce();
});
