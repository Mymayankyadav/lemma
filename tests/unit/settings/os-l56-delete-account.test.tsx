import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {authOwner, publishAuth} from '../../../src/data/authBoundary';
import {DELETE_CONFIRMATION} from '../../../src/features/settings/v6/DeleteAccount';
import {DataAccount} from '../../../src/features/settings/v7/DataAccount';

const mocks = vi.hoisted(() => ({count: vi.fn(), from: vi.fn(), rpc: vi.fn(), invoke: vi.fn(), getSession: vi.fn(), runBackup: vi.fn(), signOut: vi.fn()}));
vi.mock('../../../src/flags', () => ({isFlagOn: (key: string) => key === 'v8Look' || key === 'padLocal'}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://account-delete-fixture.example.invalid', supabasePublishableKey: 'test-publishable-key'}));
vi.mock('../../../src/data/hooks', () => ({useAuth: () => ({data: {email: 'owner@example.invalid'}})}));
vi.mock('../../../src/features/settings/v6/Export', () => ({useBackup: () => ({app: false, busy: false, run: mocks.runBackup})}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({
  from: mocks.from,
  rpc: mocks.rpc,
  functions: {invoke: mocks.invoke},
  auth: {getUser: async () => ({data: {user: {id: authOwner()}}, error: null}), getSession: mocks.getSession, signOut: mocks.signOut},
})}));

const initiatingOwner = 'synthetic-settings-owner';
function sessionFor(owner: string | null) {
  const session_id = '80000000-0000-4000-8000-000000000001';
  const access_token = [btoa('{}'), btoa(JSON.stringify({sub: owner, session_id})), 'test'].join('.');
  return {data: {session: {user: {id: owner}, access_token}}, error: null};
}

let host: HTMLDivElement, root: Root, cache: QueryClient;
const click = async (label: string) => act(async () => button(label).click());
const button = (label: string) => [...host.querySelectorAll('button')].find(node => node.textContent === label)!;
const confirmation = () => host.querySelector<HTMLInputElement>('input[aria-label="Type delete confirmation"]')!;

async function type(value: string) {
  await act(async () => {
    const input = confirmation();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  window.history.replaceState({}, '', '/lemma/?demo=0');
  publishAuth({id: initiatingOwner});
  mocks.invoke.mockReset();
  mocks.getSession.mockReset().mockImplementation(() => Promise.resolve(sessionFor(authOwner())));
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/functions/v1/account-delete' && init?.method === 'POST') {
      mocks.invoke('account-delete', {body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('authorization')});
      return Response.json({error: 'Deletion unavailable'}, {status: 503});
    }
    return Response.json({error: 'Unexpected request'}, {status: 403});
  });
  mocks.count.mockReset().mockImplementation(async (table: string) => ['money_grants', 'tutor_grants', 'exam_tutor_grants'].includes(table) ?
    {count: null, error: {code: '42501', message: 'permission denied'}} : {count: table === 'cards' ? 1240 : 2, error: null});
  mocks.from.mockReset().mockImplementation((table: string) => ({select: (selection: string, options: unknown) => ({
    eq: (column: string, owner: string) => ({abortSignal: () => mocks.count(table, selection, options, column, owner)}),
  })}));
  mocks.rpc.mockReset().mockImplementation((name: string, args?: {p_table: string; p_cursor: string | null; p_limit: number}) => ({
    abortSignal: async () => {
      if (name === 'money_snapshot') return {data: {connections: Array.from({length: 50}, (_, index) => ({id: `money-${index}`}))}, error: null};
      if (name === 'lemma_export_page' && args?.p_limit === 100 && args.p_cursor === null &&
        ['tutor_grants','exam_tutor_grants'].includes(args.p_table)) {
        const count = args.p_table === 'tutor_grants' ? 3 : 2;
        return {data: {rows: Array.from({length: count}, (_, index) => ({user_id: 'synthetic-settings-owner',
          id: `${args.p_table}-${index}`, turn_id: `turn-${index}`, revoked_at: index === 0 ? '2026-01-02T00:00:00Z' : null,
          expires_at: '2099-01-01T00:00:00Z'})), nextCursor: null}, error: null};
      }
      return {data: null, error: {code: '42501', message: 'permission denied'}};
    },
  }));
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
});
afterEach(async () => {await act(async () => root.unmount());cache.clear();host.remove();publishAuth(null);vi.unstubAllGlobals();});

async function render() {
  await act(async () => root.render(<MemoryRouter><QueryClientProvider client={cache}>
    <DataAccount demo={false} onSignOut={vi.fn()} signingOut={false}/>
  </QueryClientProvider></MemoryRouter>));
}

describe('OS-L56 Delete account confirmation', () => {
  it('loads owner-scoped exact counts on demand and requires both typed text and the backup acknowledgment', async () => {
    await render();
    expect(mocks.count).not.toHaveBeenCalled();
    await click('Delete account');
    await vi.waitFor(() => expect(host.querySelector('[aria-label="Data that will be deleted"]')?.textContent).toContain('Cards1,240'));
    expect(mocks.count).toHaveBeenCalledWith('cards', '*', {head: true, count: 'exact'}, 'user_id', 'synthetic-settings-owner');
    expect(mocks.count).toHaveBeenCalledWith('money_entries', '*', {head: true, count: 'exact'}, 'user_id', 'synthetic-settings-owner');
    const summary = host.querySelector('[aria-label="Data that will be deleted"]');
    expect(summary?.textContent).toContain('Life chat grants2');
    expect(summary?.textContent).toContain('Site access grants2');
    expect(summary?.textContent).toContain('Tutor grants5');
    expect(summary?.textContent).toContain('Money chat grantsAt least 50');
    expect(mocks.rpc).toHaveBeenCalledWith('money_snapshot');
    expect(mocks.rpc).toHaveBeenCalledWith('lemma_export_page', {p_table: 'tutor_grants', p_cursor: null, p_limit: 100});
    expect(mocks.rpc).toHaveBeenCalledWith('lemma_export_page', {p_table: 'exam_tutor_grants', p_cursor: null, p_limit: 100});
    expect(mocks.from).not.toHaveBeenCalledWith('money_grants');
    expect(mocks.from).not.toHaveBeenCalledWith('tutor_grants');
    expect(mocks.from).not.toHaveBeenCalledWith('exam_tutor_grants');
    expect(button('Delete account permanently').disabled).toBe(true);
    await type(DELETE_CONFIRMATION);
    expect(button('Delete account permanently').disabled).toBe(true);
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await type('DELETE MY ACCOUN');
    expect(button('Delete account permanently').disabled).toBe(true);
    await type(DELETE_CONFIRMATION);
    expect(button('Delete account permanently').disabled).toBe(false);
    expect(mocks.invoke).not.toHaveBeenCalled();
    await click('Delete account permanently');
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('account-delete', {
      body: {confirmation: DELETE_CONFIRMATION, exportAcknowledged: true},
      authorization: `Bearer ${sessionFor(initiatingOwner).data.session.access_token}`,
    });
    expect(host.querySelector('dialog [role="alert"]')?.textContent).toMatch(/Could not verify complete account deletion/);
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it('never invokes the destructive endpoint when the shared session changes during authorization', async () => {
    await render();
    await click('Delete account');
    await type(DELETE_CONFIRMATION);
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    let resolveSession!: (value: ReturnType<typeof sessionFor>) => void;
    mocks.getSession.mockReturnValueOnce(new Promise<ReturnType<typeof sessionFor>>(resolve => {resolveSession = resolve;}));
    await click('Delete account permanently');
    expect(mocks.getSession).toHaveBeenCalledTimes(1);
    await act(async () => {
      publishAuth({id: 'another-settings-owner'});
      resolveSession(sessionFor('another-settings-owner'));
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(confirmation()).toBeNull();
  });

  it('clears the typed confirmation and export acknowledgment after closing the sheet', async () => {
    await render();
    await click('Delete account');
    await type(DELETE_CONFIRMATION);
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button('Delete account permanently').disabled).toBe(false);
    await click('Keep account');
    await click('Delete account');
    expect(confirmation().value).toBe('');
    expect(button('Delete account permanently').disabled).toBe(true);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('keeps the saved notes route and link label available in the v8 account page', async () => {
    await render();
    const saved = host.querySelector('[data-setting-id="device-notes"] a');
    expect(saved?.textContent).toBe('Open saved notes');
    expect(saved?.getAttribute('href')).toBe('/pad');
  });
});
