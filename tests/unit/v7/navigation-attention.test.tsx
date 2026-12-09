import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {authOwner, publishAuth} from '../../../src/data/authBoundary';
import More from '../../../src/features/browser-hub/More';
import {useNavigationAttention} from '../../../src/features/browser-hub/navigationAttention';

const db = vi.hoisted(() => ({from: vi.fn(), rpc: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => db}));

const example = {
  life_proposals: [
    {user_id: 'owner-a', status: 'pending', kind: 'memory'},
    {user_id: 'owner-a', status: 'pending', kind: 'capture'},
    {user_id: 'owner-a', status: 'pending', kind: 'collection'},
    {user_id: 'owner-a', status: 'approved', kind: 'memory'},
    {user_id: 'someone-else', status: 'pending', kind: 'memory'},
  ],
  life_policy: [
    {user_id: 'owner-a', enabled: true, generation: 4},
    {user_id: 'owner-b', enabled: false, generation: 4},
  ],
  life_access_requests: [
    {user_id: 'owner-a', generation: 4, decision: 'pending', 'life_clients.status': 'active', deadline_at: '2099-01-01'},
    {user_id: 'owner-a', generation: 3, decision: 'pending', 'life_clients.status': 'active', deadline_at: '2099-01-01'},
    {user_id: 'owner-a', generation: 4, decision: 'approved', 'life_clients.status': 'active', deadline_at: '2099-01-01'},
    {user_id: 'owner-a', generation: 4, decision: 'pending', 'life_clients.status': 'suspended', deadline_at: '2099-01-01'},
    {user_id: 'owner-a', generation: 4, decision: 'pending', 'life_clients.status': 'active', deadline_at: '2000-01-01'},
    {user_id: 'owner-b', generation: 4, decision: 'pending', 'life_clients.status': 'active', deadline_at: '2099-01-01'},
  ],
};

let host: HTMLDivElement, root: Root, cache: QueryClient;
let securityUnavailable: boolean;
let connectionsUnavailable: boolean, reviewsUnavailable: boolean;

function query(table: keyof typeof example) {
  let rows: Record<string, string | number | boolean>[] = [...example[table]];
  let head = false;
  const result = async () => (securityUnavailable && table === 'life_access_requests') || (reviewsUnavailable && table === 'life_proposals')
    ? {error: new Error('Unavailable'), count: null, data: null}
    : {error: null, count: head ? rows.length : null, data: head ? null : rows[0] ?? null};
  const builder = {
    select: (_columns: string, options?: {head: boolean}) => {
      head = options?.head ?? false;
      return builder;
    },
    eq: (column: string, value: string | number | boolean) => {
      rows = rows.filter(row => row[column] === value);
      return builder;
    },
    neq: (column: string, value: string) => {
      rows = rows.filter(row => row[column] !== value);
      return builder;
    },
    gt: (column: string, value: string) => {
      rows = rows.filter(row => String(row[column]) > value);
      return builder;
    },
    abortSignal: () => builder,
    maybeSingle: result,
    then: (resolve: (value: Awaited<ReturnType<typeof result>>) => void) => result().then(resolve),
  };
  return builder;
}

function DockCountProbe({read = true}: {read?: boolean}) {
  return <output data-count>{useNavigationAttention(read).total}</output>;
}

const flushQueries = () => act(async () => new Promise<void>(resolve => setTimeout(resolve, 0)));

async function render() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={['/more']}><DockCountProbe/><More/></MemoryRouter>
  </QueryClientProvider>));
  await flushQueries();
}

const row = (name: string) => host.querySelector<HTMLAnchorElement>(`a[aria-label="${name}"]`)!;
const dockCount = () => host.querySelector('[data-count]')?.textContent;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState(null, '', '/?demo=0&flags=osNav,v8Look,life');
  localStorage.removeItem('lemma.os-navigation');
  publishAuth({id: 'owner-a'});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  securityUnavailable = false;
  connectionsUnavailable = false;
  reviewsUnavailable = false;
  db.from.mockImplementation(query);
  db.rpc.mockImplementation(async () => connectionsUnavailable ? {error: new Error('Unavailable'), data: null} : ({error: null, data: authOwner() === 'owner-a' ? [
    {status: 'needs_auth'}, {status: 'error'}, {status: 'ready'}, {status: 'disconnected'}, {status: 'quota'},
  ] : []}));
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  publishAuth(null);
  sessionStorage.removeItem('lemma.demo');
  history.replaceState(null, '', '/');
});

describe('More attention', () => {
  it('uses cached counts while the dock defers its own reads', async () => {
    const renderDock = async (read: boolean) => {
      await act(async () => root.render(<QueryClientProvider client={cache}><DockCountProbe read={read}/></QueryClientProvider>));
      await flushQueries();
    };
    await renderDock(false);
    expect(dockCount()).toBe('0');
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();

    await renderDock(true);
    await vi.waitFor(() => expect(dockCount()).toBe('5'));
    const calls = db.from.mock.calls.length;

    await renderDock(false);
    expect(dockCount()).toBe('5');
    expect(db.from).toHaveBeenCalledTimes(calls);
    expect(db.rpc).toHaveBeenCalledOnce();
  });

  it('keeps the More return destination available to a device using Option A', async () => {
    localStorage.setItem('lemma.os-navigation', 'A');
    await render();
    expect(host.querySelector('h1')?.textContent).toBe('More');
    expect(row('Notebook').getAttribute('href')).toBe('/more/notebook');
  });

  it('explains where to enable Reader while its independent flag is off', async () => {
    history.replaceState(null, '', '/?demo=0&flags=osNav,v8Look,life,-reader');
    await render();
    expect(row('Reader').getAttribute('href')).toBe('/more/availability/reader');
    expect(row('Reader').textContent).toContain('Reader is turned off on this device');
  });

  it.each(['connections', 'reviews'] as const)('retains known Life attention when the %s read fails, then retries', async unavailable => {
    connectionsUnavailable = unavailable === 'connections';
    reviewsUnavailable = unavailable === 'reviews';
    await render();
    await vi.waitFor(() => expect(host.querySelector('.v8-banner')?.textContent)
      .toContain('Could not refresh attention counts'));
    expect(dockCount()).toBe('3');
    expect(row('Life').getAttribute('aria-description')).toBe('2 items need you');
    expect(row('Life').querySelector('.workspace-more-count')?.textContent).toBe('2');
    connectionsUnavailable = false;
    reviewsUnavailable = false;
    await act(async () => host.querySelector<HTMLButtonElement>('.v8-banner button')!.click());
    await flushQueries();
    await vi.waitFor(() => expect(dockCount()).toBe('5'));
    expect(row('Life').getAttribute('aria-description')).toBe('4 items need you');
    expect(host.querySelector('.v8-banner')).toBeNull();
  });

  it('combines Life and actionable Security counts for the dock and gives both rows text', async () => {
    await render();
    await vi.waitFor(() => expect(dockCount()).toBe('5'));
    const links = host.querySelectorAll('[aria-label="More destinations"] a');
    expect(Array.from(links, link => link.getAttribute('aria-label'))).toEqual([
      'Life', 'Progress', 'Calendar', 'Reader', 'Tasks', 'Notebook', 'Security', 'Settings',
    ]);
    expect(host.querySelector('#more-browser-title')?.textContent).toBe('Browser and Claude');
    expect(host.querySelector('.workspace-more-browser-actions a')?.getAttribute('href')).toBe('/browser');
    expect(host.querySelector('.workspace-more-browser-actions a:last-child')?.getAttribute('href')).toBe('/browser?section=drive');
    expect(row('Notebook').getAttribute('href')).toBe('/more/notebook');
    expect(row('Life').getAttribute('aria-description')).toBe('4 items need you');
    expect(row('Life').querySelector('.workspace-more-count')?.textContent).toBe('4');
    expect(row('Security').getAttribute('aria-description')).toBe('1 item needs you');
    expect(row('Security').querySelector('.workspace-more-count')?.textContent).toBe('1');
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('life_sync_status');
  });

  it('clears the former owner’s counts after an account change', async () => {
    await render();
    await vi.waitFor(() => expect(dockCount()).toBe('5'));
    await act(async () => publishAuth({id: 'owner-b'}));
    expect(dockCount()).toBe('0');
    expect(row('Life').hasAttribute('aria-description')).toBe(false);
    expect(row('Security').hasAttribute('aria-description')).toBe(false);
  });

  it.each([['1', 3], ['first-use', 2]])('matches Life’s attention count for demo profile %s', async (profile, count) => {
    history.replaceState(null, '', `/?demo=${profile}&flags=osNav,v8Look,life`);
    await render();
    await vi.waitFor(() => expect(dockCount()).toBe(String(count)));
    expect(row('Life').getAttribute('aria-description')).toBe(`${count} items need you`);
    expect(row('Life').querySelector('.workspace-more-count')?.textContent).toBe(String(count));
    expect(row('Security').querySelector('.workspace-more-count')).toBeNull();
  });

  it('does not read Life or Security data when Life is turned off', async () => {
    history.replaceState(null, '', '/?demo=0&flags=osNav,v8Look,-life');
    await render();
    expect(dockCount()).toBe('0');
    expect(host.querySelectorAll('.workspace-more-count')).toHaveLength(0);
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('keeps the available counts visible and retries the failed Security read', async () => {
    securityUnavailable = true;
    await render();
    await vi.waitFor(() => expect(host.querySelector('.v8-banner')?.textContent)
      .toContain('Could not refresh attention counts'));
    expect(dockCount()).toBe('4');
    expect(row('Security').querySelector('.workspace-more-count')).toBeNull();
    securityUnavailable = false;
    await act(async () => host.querySelector<HTMLButtonElement>('.v8-banner button')!.click());
    await flushQueries();
    await vi.waitFor(() => expect(dockCount()).toBe('5'));
    expect(host.querySelector('.v8-banner')).toBeNull();
  });
});
