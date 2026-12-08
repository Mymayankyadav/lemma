import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {authOwner, publishAuth} from '../../../src/data/authBoundary';
import {DELETE_CONFIRMATION} from '../../../src/features/settings/v6/DeleteAccount';
import {DataAccount} from '../../../src/features/settings/v7/DataAccount';

const mocks = vi.hoisted(() => ({count: vi.fn(), from: vi.fn(), invoke: vi.fn(), runBackup: vi.fn(), signOut: vi.fn()}));
vi.mock('../../../src/flags', () => ({isFlagOn: (key: string) => key === 'v8Look'}));
vi.mock('../../../src/data/hooks', () => ({useAuth: () => ({data: {email: 'owner@example.invalid'}})}));
vi.mock('../../../src/features/settings/v6/Export', () => ({useBackup: () => ({app: false, busy: false, run: mocks.runBackup})}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({
  from: mocks.from,
  functions: {invoke: mocks.invoke},
  auth: {getUser: async () => ({data: {user: {id: authOwner()}}, error: null}), signOut: mocks.signOut},
})}));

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
  publishAuth({id: 'synthetic-settings-owner'});
  mocks.invoke.mockReset().mockResolvedValue({error: {status: 503}, data: null});
  mocks.count.mockReset().mockImplementation(async (table: string) => ({count: table === 'cards' ? 1240 : 2, error: null}));
  mocks.from.mockReset().mockImplementation((table: string) => ({select: (selection: string, options: unknown) => ({
    eq: (column: string, owner: string) => mocks.count(table, selection, options, column, owner),
  })}));
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
});
afterEach(async () => {await act(async () => root.unmount());cache.clear();host.remove();publishAuth(null);});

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
    expect(host.querySelector('[aria-label="Data that will be deleted"]')?.textContent).toContain('Access grants8');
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
    });
    expect(host.querySelector('dialog [role="alert"]')?.textContent).toMatch(/Could not verify complete account deletion/);
    expect(mocks.signOut).not.toHaveBeenCalled();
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
});
