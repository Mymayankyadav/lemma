import {defaultScheduler, notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import BrowserHubPage from '../../../src/features/browser-hub/Page';
import {refreshLifeFeeds} from '../../../src/features/life/LifeQueries';
import {UniversalBarProvider} from '../../../src/ui/v8';

const {from, nextWake} = vi.hoisted(() => ({from: vi.fn(), nextWake: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({
  from: (table: string) => table === 'life_next_snooze_v'
    ? {select: () => ({maybeSingle: nextWake})} : from(table),
})}));

type Response = {data: unknown; error: null | {message: string}};
const date = '2026-12-08T02:00:00Z';

function response(rows: unknown[] | Promise<Response>) {
  const pending = Array.isArray(rows) ? Promise.resolve({data: rows, error: null}) : rows;
  return Object.assign(pending, {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(),
  });
}

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let previousUrl: string;
let previousActEnvironment: unknown;

beforeEach(() => {
  nextWake.mockReset().mockResolvedValue({data: null, error: null});
  previousActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  previousUrl = window.location.href;
  window.history.replaceState(null, '', '?flags=v8Look,life,osNav');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
  notifyManager.setScheduler(queueMicrotask);
  publishAuth({id: 'owner-browser-view'});
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  notifyManager.setScheduler(defaultScheduler);
  host.remove();
  publishAuth(null);
  from.mockReset();
  sessionStorage.removeItem('lemma.demo');
  localStorage.removeItem('lemma.example.life-collections.v1');
  window.history.replaceState(null, '', previousUrl);
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
});

async function render(route = '/browser', open = vi.fn()) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[route]}>
      <UniversalBarProvider onOpen={open}><BrowserHubPage/></UniversalBarProvider>
    </MemoryRouter>
  </QueryClientProvider>));
  return open;
}

async function waitFor(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {});
    assertion();
  }, {interval: 10});
}

function section(name: string) {
  const link = Array.from(host.querySelectorAll<HTMLAnchorElement>('nav a')).find(item => item.textContent === name);
  if (!link) throw new Error(`Missing ${name} section`);
  return link;
}

function webActivity(title: string, url: string | null = null) {
  return {id: title, title, summary: 'Saved activity', source_label: 'Web connector', occurred_at: date, external_url: url};
}

test('the shared bar opens from Browser and the demo and phone-owned sections make no data request', async () => {
  window.history.replaceState(null, '', '?demo=1&flags=v8Look,life,osNav');
  localStorage.setItem('lemma.example.life-collections.v1', JSON.stringify([{id: 'sample', title: 'Analysis reading list', rows: []}]));
  const open = await render();
  expect(host.querySelector('main h1')?.textContent).toBe('Browser');
  expect(host.textContent).toContain('No recent web activity.');
  expect(host.querySelector('iframe')).toBeNull();

  const bar = host.querySelector<HTMLButtonElement>('.v8-universal-bar')!;
  await act(async () => bar.click());
  expect(open).toHaveBeenCalledExactlyOnceWith({kind: 'search'}, bar);

  const entries = [
    ['Bookmarks', 'Bookmarks and history stay on your phone', null],
    ['History', 'Bookmarks and history stay on your phone', null],
    ['Pinned answers', 'Pinned answers stay on your phone', null],
    ['Collections', 'No saved collections.', '/life/web'],
    ['Memories', 'No saved memories.', '/life/memory'],
    ['Drive tasks', 'No Drive tasks.', '/settings?section=security&view=browser-safety'],
  ] as const;
  for (const [name, note, destination] of entries) {
    await act(async () => section(name).click());
    expect(section(name).getAttribute('aria-current')).toBe('page');
    expect(host.querySelector('#browser-hub-title')?.textContent).toBe(name);
    const message = host.querySelector('.browser-hub-note')!;
    expect((message.querySelector('p') ?? message).textContent).toBe(note);
    expect([...message.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(destination ? [destination] : []);
  }
  expect(from).not.toHaveBeenCalled();
  expect(nextWake).not.toHaveBeenCalled();
});

test('recent Life activity recovers from a read failure and only real safe URLs activate a new tab', async () => {
  let finish: (result: Response) => void = () => {};
  const initial = response(new Promise(resolve => {finish = resolve;}));
  const success = response([
    webActivity('Account reading', 'https://journal.invalid/reading'),
    webActivity('Plain activity', 'javascript:alert(1)'),
    webActivity('Credentials link', 'https://user:password@journal.invalid/reading'),
  ]);
  from.mockReturnValueOnce(initial).mockReturnValueOnce(success);
  await render();
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Loading recent web activity…');
  await act(async () => finish({data: null, error: {message: 'network failed'}}));
  await waitFor(() => expect(host.textContent).toContain('Recent web activity could not be loaded'));
  const retry = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Retry');
  await act(async () => retry?.click());
  await waitFor(() => expect(host.textContent).toContain('Account reading'));

  expect(from.mock.calls).toEqual([['life_activity_triage_v'], ['life_activity_triage_v']]);
  expect(success.eq.mock.calls).toEqual([['kind', 'web']]);
  expect(success.limit).toHaveBeenCalledExactlyOnceWith(30);
  const panel = host.querySelector('.browser-hub-panel')!;
  const links = panel.querySelectorAll<HTMLAnchorElement>('a');
  expect(links).toHaveLength(1);
  expect(links[0]).toMatchObject({href: 'https://journal.invalid/reading', target: '_blank', rel: 'noopener noreferrer'});
  expect(links[0].textContent).toContain('journal.invalid');
  expect(panel.textContent).toContain('Plain activity');
  expect(panel.textContent).toContain('Credentials link');
  expect(panel.querySelector('iframe')).toBeNull();
});

test('only the selected synced section is loaded and collection links handle typed and legacy rows', async () => {
  const drive = response([{id: 'drive-1', task: 'Compare two papers', state: 'active', started_at: date}]);
  const memories = response([{id: 'mem-1', title: 'Reading preference', source_label: 'From browsing', body: 'Keep notation notes nearby.'}]);
  const collections = response([
    {id: 'coll-1', title: 'Typed collection', columns: [{name: 'Reference', type: 'url', key: 'ref'}], rows: [
      {position: 1, title: null, url: null, note: '', data: {ref: 'https://reference.invalid/a'}},
    ]},
    {id: 'coll-2', title: 'Legacy collection', rows: [
      {position: 1, title: 'Lecture notes', url: 'https://notes.invalid/a', note: 'Start here'},
    ]},
  ]);
  from.mockImplementation((table: string) => ({life_browser_sessions: drive, life_memory_index_v: memories, life_collections: collections}[table]));

  await render('/browser?section=drive');
  await waitFor(() => expect(host.textContent).toContain('Compare two papers'));
  expect(host.textContent).toContain('Active');
  expect(drive.eq).toHaveBeenCalledExactlyOnceWith('mode', 'drive');
  expect(from.mock.calls).toEqual([['life_browser_sessions']]);

  await act(async () => section('Memories').click());
  await waitFor(() => expect(host.textContent).toContain('Keep notation notes nearby.'));
  expect(host.textContent).toContain('From browsing');

  await act(async () => section('Collections').click());
  await waitFor(() => expect(host.querySelectorAll('summary')).toHaveLength(2));
  const [typed, legacy] = Array.from(host.querySelectorAll('summary'));
  expect(typed.textContent).toBe('Typed collection');
  expect(legacy.textContent).toBe('Legacy collection');
  await act(async () => {typed.click(); legacy.click();});
  expect(host.querySelectorAll('details[open]')).toHaveLength(2);
  expect(Array.from(host.querySelectorAll<HTMLAnchorElement>('details a'), anchor => [anchor.href, anchor.target])).toEqual([
    ['https://reference.invalid/a', '_blank'], ['https://notes.invalid/a', '_blank'],
  ]);
  expect(from.mock.calls).toEqual([['life_browser_sessions'], ['life_memory_index_v'], ['life_collections']]);
  expect(nextWake).not.toHaveBeenCalled();
});

test.each([
  {sectionName: 'Recent web activity', row: webActivity('Paper dismissed in Life'), empty: 'No recent web activity.',
    refresh: (client: QueryClient) => refreshLifeFeeds(client, false)},
  {sectionName: 'Collections', row: {id: 'collection', title: 'Collection removed in Life', rows: []}, empty: 'No saved collections.',
    refresh: (client: QueryClient) => client.invalidateQueries({queryKey: ['life-collections', false]})},
  {sectionName: 'Memories', row: {id: 'memory', title: 'Memory changed in Life', body: 'Previous text'}, empty: 'No saved memories.',
    refresh: (client: QueryClient) => client.invalidateQueries({queryKey: ['life-memories', false, 'editable']})},
])('returning to Browser after a Life change refreshes $sectionName', async ({sectionName, row, empty, refresh}) => {
  cache.setDefaultOptions({queries: {retry: false, staleTime: 30_000}});
  // This exercises Life's explicit refresh after an already observed snooze read.
  if (sectionName === 'Recent web activity') cache.setQueryData(['life-v8-next-snooze', false], null);
  from.mockReturnValueOnce(response([row])).mockReturnValueOnce(response([]));
  await render('/browser?section=tabs');
  await act(async () => section(sectionName).click());
  await waitFor(() => expect(host.textContent).toContain(row.title));

  await act(async () => section('Bookmarks').click());
  await act(async () => refresh(cache));
  await act(async () => section(sectionName).click());

  await waitFor(() => expect(host.textContent).toContain(empty));
  expect(host.textContent).not.toContain(row.title);
  expect(from).toHaveBeenCalledTimes(2);
});

test('an account change hides cached browser activity while the next owner loads', async () => {
  // Start with a warm wake cache so this test isolates the account change.
  cache.setQueryData(['life-v8-next-snooze', false], null);
  let finish: (result: Response) => void = () => {};
  from.mockReturnValueOnce(response([webActivity('First owner reading')]))
    .mockReturnValueOnce(response(new Promise(resolve => {finish = resolve;})));
  await render();
  await waitFor(() => expect(host.textContent).toContain('First owner reading'));

  await act(async () => publishAuth({id: 'second-owner-browser-view'}));
  expect(host.textContent).not.toContain('First owner reading');
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Loading recent web activity…');
  await act(async () => finish({data: [webActivity('Second owner reading')], error: null}));
  await waitFor(() => expect(host.textContent).toContain('Second owner reading'));
  expect(host.textContent).not.toContain('First owner reading');
});

test('returns snoozed web activity on its deadline while Browser stays open', async () => {
  vi.useFakeTimers();
  try {
    const deadline = Date.now() + 1_000;
    const waiting = () => Date.now() < deadline;
    nextWake.mockImplementation(async () => ({
      data: {snoozed_until: waiting() ? new Date(deadline).toISOString() : null}, error: null,
    }));
    from.mockImplementation(() => response(waiting() ? [] : [webActivity('Returned reading')]));
    await render();
    expect(host.textContent).toContain('No recent web activity.');
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(host.textContent).not.toContain('Returned reading');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(host.textContent).toContain('Returned reading');
  } finally {
    vi.useRealTimers();
  }
});

test('loads Recent web activity while the optional snooze lookup is pending', async () => {
  let release!: (result: Response) => void;
  const wake = new Promise<Response>(resolve => { release = resolve; });
  nextWake.mockReturnValueOnce(wake);
  from.mockImplementation(() => response([webActivity('Available reading')]));
  try {
    await render();
    expect(nextWake).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledExactlyOnceWith('life_activity_triage_v');
    expect(host.textContent).toContain('Available reading');
  } finally {
    await act(async () => release({data: null, error: null}));
  }
});

test('refreshes a cold feed if the first snooze read completes after expiry', async () => {
  vi.useFakeTimers();
  let release!: (result: Response) => void;
  try {
    const deadline = Date.now() + 1_000;
    const wake = new Promise<Response>(resolve => { release = resolve; });
    nextWake.mockReturnValueOnce(wake);
    from.mockImplementation(() => response([
      webActivity('Available now'),
      ...(Date.now() < deadline ? [] : [webActivity('Returned after wake')]),
    ]));
    await render();
    expect(host.textContent).toContain('Available now');
    expect(host.textContent).not.toContain('Returned after wake');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      release({data: null, error: null});
    });
    expect(host.textContent).toContain('Returned after wake');
    expect(from).toHaveBeenCalledTimes(2);
  } finally {
    release({data: null, error: null});
    vi.useRealTimers();
  }
});

test('checks for newly due items when an initial feed snapshot is still in flight at the first wake read', async () => {
  vi.useFakeTimers();
  let resolveWake!: (result: Response) => void;
  let releaseFeed!: (result: Response) => void;
  try {
    const deadline = Date.now() + 1_000;
    nextWake.mockReturnValueOnce(new Promise(resolve => { resolveWake = resolve; }));
    from.mockReturnValueOnce(response(new Promise(resolve => { releaseFeed = resolve; })))
      .mockImplementation(() => response(Date.now() < deadline ? [] : [webActivity('Returned across expiry')]));
    await render();
    expect(from).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Loading recent web activity');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      resolveWake({data: null, error: null});
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
      releaseFeed({data: [], error: null});
    });
    expect(host.textContent).toContain('Returned across expiry');
    expect(from).toHaveBeenCalledTimes(2);
  } finally {
    resolveWake({data: null, error: null});
    releaseFeed({data: [], error: null});
    vi.useRealTimers();
  }
});
