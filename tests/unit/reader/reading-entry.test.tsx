import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import Page from '../../../src/features/reader/read/Page';
import {readerRoutes} from '../../../src/features/reader/read/routes';
import type {LiveReadingBook} from '../../../src/features/reader/shared/liveReader';
import type {ReadingPosition, ProgressChange} from '../../../src/features/reader/shared/readingModel';

const mocks = vi.hoisted(() => ({book: vi.fn(), section: vi.fn(), view: vi.fn(), resumePosition: vi.fn(), resumeProgress: vi.fn(),
  savePosition: vi.fn(), saveProgress: vi.fn(), owner: 'owner', flushOnUnmount: false, v8: false, wide: false, reader: true}));
vi.mock('../../../src/flags', async original => ({...await original<typeof import('../../../src/flags')>(),
  isFlagOn: (flag: string) => flag === 'reader' && mocks.reader || flag === 'v8Look' && mocks.v8 || flag === 'v7Shell',
}));
vi.mock(import('../../../src/data/authBoundary'), async importOriginal => ({
  ...await importOriginal(),
  authOwner: () => mocks.owner,
  authSignedOut: () => false,
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/reader/read/ReaderFrame', () => ({
  default: ({children}: {children: ReactNode}) => <div>{children}</div>,
  useReaderLayout: () => mocks.wide ? 'wide' : 'phone',
}));
vi.mock('../../../src/features/reader/read/ReadingView', async () => {
  const {useLayoutEffect} = await import('react');
  return {default: (props: {section: {id: string};
    savePosition: (position: ReadingPosition) => Promise<void>; saveProgress: (change: ProgressChange) => Promise<void>;
  }) => {
    const {section, savePosition, saveProgress} = props;
    mocks.view(section.id, props);
    useLayoutEffect(() => () => {
      if (mocks.flushOnUnmount) {void savePosition(observation); void saveProgress(elapsed);}
    }, []);
    return <p data-section>{section.id}</p>;
  }};
});
vi.mock('../../../src/features/reader/shared/liveReader', () => ({liveReader: {
  book: mocks.book, section: mocks.section, resumeProgress: mocks.resumeProgress, resumePosition: mocks.resumePosition,
  savePosition: mocks.savePosition, saveProgress: mocks.saveProgress, pdfUrl: async () => null,
}}));

const book: LiveReadingBook = {
  ownerId: 'owner', id: 'book', title: 'Book', returnTo: '/', pdf: false, pageCount: null, structureVersion: 1, progress: [],
  source: {filename: 'book.md', storage_path: null, outline: [], has_text: true, version: 1, projects: null},
  sections: ['laptop', 'phone'].map((id, ord) => ({id, ord, parentId: null, kind: 'section', title: id, minutes: {}})),
  position: {sectionId: 'laptop', layer: 'original', anchor: {block: null, offset: 0, fraction: 0}, updatedAt: 10},
};
const observation: ReadingPosition = {sectionId: 'laptop', layer: 'original', anchor: {block: null, offset: 0, fraction: .3}, updatedAt: 30};
const elapsed: ProgressChange = {sectionId: 'laptop', layer: 'original', seconds: 2, finished: false};
let host: HTMLDivElement, root: Root, client: QueryClient;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  mocks.book.mockReset();
  mocks.section.mockReset().mockResolvedValue({original: {blocks: []}});
  mocks.view.mockReset();
  mocks.resumePosition.mockReset().mockResolvedValue(null);
  mocks.resumeProgress.mockReset().mockResolvedValue(undefined);
  mocks.savePosition.mockReset().mockResolvedValue(null);
  mocks.saveProgress.mockReset().mockResolvedValue({...elapsed, state: 'reading'});
  mocks.owner = 'owner';
  mocks.flushOnUnmount = false;
  mocks.v8 = false;
  mocks.wide = false;
  mocks.reader = true;
  window.history.replaceState({}, '');
  client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: 30_000}}});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router.dispose();
  client.clear();
  host.remove();
  window.history.replaceState({}, '');
});

it.each([
  {wide: true, v8: false, query: '', expected: 'explained'},
  {wide: false, v8: false, query: '', expected: 'original'},
  {wide: true, v8: true, query: '', expected: 'original'},
  {wide: false, v8: false, query: '?layer=explained', expected: 'explained'},
])('routes a saved Original side-pane quote with wide=$wide, v8=$v8, query=$query', async ({wide, v8, query, expected}) => {
  mocks.wide = wide; mocks.v8 = v8;
  const anchor = {block: null, offset: 0, fraction: 0, originalText: true,
    quote: {exact: 'The saved Original passage.', prefix: '', suffix: ''}};
  mocks.book.mockResolvedValue({...book, position: {...book.position!, layer: 'explained', anchor}});
  router = createMemoryRouter([{path: '/read/:book/:section?', element: <Page/>}], {initialEntries: ['/read/book' + query]});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(() => expect(mocks.view.mock.lastCall?.[1]).toMatchObject({layer: expected, restore: anchor}));
});

it('waits for the current device-independent position when a bare route reopens inside the cache window', async () => {
  let reply!: (value: LiveReadingBook) => void;
  mocks.book.mockImplementation(() => new Promise<LiveReadingBook>(resolve => {reply = resolve;}));
  client.setQueryData(['reader-book', 'owner', 'book'], book);
  router = createMemoryRouter([{path: '/read/:book/:section?', element: <Page/>}], {initialEntries: ['/read/book']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  expect(mocks.book).toHaveBeenCalledWith('book');
  expect(mocks.view).not.toHaveBeenCalled();
  expect(mocks.resumePosition).not.toHaveBeenCalled();
  expect(host.textContent).toContain('Opening book');
  await act(async () => reply({...book, position: {...book.position!, sectionId: 'phone', updatedAt: 20}}));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(host.querySelector('[data-section]')?.textContent).toBe('phone');
  });
  expect(mocks.view.mock.calls.every(([id]) => id === 'phone')).toBe(true);
  expect(mocks.resumePosition).toHaveBeenCalledExactlyOnceWith('book', 'owner');
  await act(async () => {window.dispatchEvent(new Event('online'));});
  expect(mocks.resumePosition).toHaveBeenCalledTimes(2);

  // A later reconnect can refresh the book without tearing down its active visit.
  let fail!: (error: Error) => void;
  mocks.book.mockImplementation(() => new Promise((_resolve, reject) => {fail = reject;}));
  let refresh!: Promise<void>;
  await act(async () => {refresh = client.refetchQueries({queryKey: ['reader-book', 'owner', 'book']});});
  expect(host.querySelector('[data-section]')?.textContent).toBe('phone');
  expect(host.textContent).not.toContain('Opening book');
  await act(async () => {fail(new Error('Temporary reconnect failure')); await refresh;});
  expect(host.querySelector('[data-section]')?.textContent).toBe('phone');
});

it('binds outgoing cleanup and reconnect callbacks to the owner that opened the book', async () => {
  mocks.book.mockResolvedValue(book);
  router = createMemoryRouter([{path: '/read/:book/:section?', element: <Page/>}], {initialEntries: ['/read/book']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(host.querySelector('[data-section]')?.textContent).toBe('laptop');
  });
  expect(mocks.savePosition).not.toHaveBeenCalled();
  expect(mocks.saveProgress).not.toHaveBeenCalled();
  mocks.owner = 'other-owner';
  await act(async () => {window.dispatchEvent(new Event('online'));});
  expect(mocks.resumePosition).toHaveBeenLastCalledWith('book', 'owner');
  expect(mocks.resumeProgress).toHaveBeenCalledWith('book', expect.any(Function), 'owner');
  mocks.flushOnUnmount = true;
  await act(async () => root.render(null));
  expect(mocks.savePosition).toHaveBeenCalledExactlyOnceWith('book', observation, 'owner');
  expect(mocks.saveProgress).toHaveBeenCalledExactlyOnceWith('book', elapsed, 'owner');
  expect(client.getQueryData(['reader-book', 'other-owner', 'book'])).toBeUndefined();
});

it.each([false, true])('restores a consumed mark/search entry without repeating its initial target (consumed=%s)', async consumed => {
  const hit = {id: 'hit', bookId: 'book', bookTitle: 'Book', sectionId: 'laptop', sectionTitle: 'laptop',
    layer: 'original', kind: 'section', snippet: 'matching phrase', rank: 64};
  const searchFocus = {hit, query: 'matching phrase'};
  window.history.replaceState({key: 'tool-entry', ...(consumed ? {readerVisitedTarget: 'tool-entry'} : {})}, '');
  mocks.book.mockResolvedValue({...book, position: observation});
  router = createMemoryRouter([{path: '/read/:book/:section?', element: <Page/>}], {initialEntries: [{
    pathname: '/read/book/laptop', search: '?mark=mark-a', key: 'tool-entry', state: {readerSearch: searchFocus},
  }]});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(mocks.view).toHaveBeenCalled();
  });
  const props = mocks.view.mock.lastCall![1];
  expect(props.ownerId).toBe('owner');
  expect(props.sourceVersion).toBe(1);
  expect(props.mark).toBe(consumed ? undefined : 'mark-a');
  expect(props.searchFocus).toEqual(consumed ? undefined : searchFocus);
  if (consumed) expect(props.restore).toEqual(observation.anchor);
  await act(async () => {await props.savePosition(observation);});
  expect(window.history.state.readerVisitedTarget).toBe('tool-entry');
});

it('checks the opening owner before returning a cached section and after an awaited section', async () => {
  mocks.book.mockResolvedValue(book);
  router = createMemoryRouter([{path: '/read/:book/:section?', element: <Page/>}], {initialEntries: ['/read/book']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(mocks.view).toHaveBeenCalled();
  });
  const props = mocks.view.mock.lastCall![1];
  const cached = client.setQueryData(['reader-book', 'owner', 'book', 'section', 'laptop', 1, 1],
    {source: 'owner-only cached section'});
  expect(await props.loadSection('laptop')).toBe(cached);
  let finish!: (value: unknown) => void;
  mocks.section.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
  const pending = props.loadSection('phone');
  mocks.owner = 'other-owner';
  const rejected = expect(pending).rejects.toThrow('signed-in account changed');
  finish({source: 'old owner'});
  await rejected;
  await expect(props.loadSection('laptop')).rejects.toThrow('signed-in account changed');
  expect(mocks.section.mock.calls.filter(([, section]) => section.id === 'phone')).toHaveLength(1);
});

it.each([false, true])('preserves imported Ask and Ask-reply section anchors through the actual route table (v8=%s)', async v8 => {
  mocks.v8 = v8;
  const sections = ['intro', 'ask', 'ask-reply'].map((anchor, ord) => ({...book.sections[0], id: `section-${ord}`, anchor, ord}));
  mocks.book.mockResolvedValue({...book, sections, position: null});
  router = createMemoryRouter(readerRoutes(), {initialEntries: ['/read/book/ask']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(host.querySelector('[data-section]')?.textContent).toBe('section-1');
  });
  expect(router.state.location.pathname).toBe('/read/book/ask');
  await act(async () => router.navigate('/read/book/ask-reply'));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(host.querySelector('[data-section]')?.textContent).toBe('section-2');
  });
  expect(router.state.location.pathname).toBe('/read/book/ask-reply');
});

it.each([false, true])('shows the not-found screen for legacy Ask suffix URLs with v8Look off (reader=%s)', async reader => {
  mocks.reader = reader;
  mocks.book.mockResolvedValue(book);
  router = createMemoryRouter(readerRoutes(), {initialEntries: ['/read/book/laptop/ask']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  expect(router.state.location.pathname).toBe('/read/book/laptop/ask');
  expect(host.querySelector('[aria-label="Page not found"]')).toBeTruthy();
  await act(async () => router.navigate('/read/book/laptop/ask-reply'));
  expect(router.state.location.pathname).toBe('/read/book/laptop/ask-reply');
  expect(host.querySelector('[aria-label="Page not found"]')).toBeTruthy();
  expect(mocks.view).not.toHaveBeenCalled();
  expect(mocks.book).not.toHaveBeenCalled();
});

it.each(['ask', 'ask-reply'])('redirects the legacy %s suffix into the v8 Ask sheet context', async suffix => {
  mocks.v8 = true;
  mocks.book.mockResolvedValue(book);
  router = createMemoryRouter(readerRoutes(), {initialEntries: ['/read/book/laptop/' + suffix + '?layer=original']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(host.querySelector('[data-section]')?.textContent).toBe('laptop');
  });
  expect(router.state.location.pathname).toBe('/read/book/laptop');
  expect(router.state.location.search).toBe('?layer=original&ask=1');
  expect(mocks.view.mock.lastCall?.[1].askOnOpen).toBe(true);
});

it.each(['ask', 'ask-reply'])('redirects the %s suffix after enabling Beta on the same router', async suffix => {
  mocks.reader = false;
  mocks.book.mockResolvedValue(book);
  router = createMemoryRouter([...readerRoutes(), {path: '/', element: <p>Today</p>},
    {path: '*', element: <p>Page not found</p>}], {initialEntries: ['/']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  expect(host.textContent).toBe('Today');

  mocks.reader = true;
  mocks.v8 = true;
  await act(async () => router.navigate('/read/book/laptop/' + suffix + '?layer=original'));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expect(router.state.location.pathname).toBe('/read/book/laptop');
    expect(mocks.view.mock.lastCall?.[1].askOnOpen).toBe(true);
  });
  expect(router.state.location.search).toBe('?layer=original&ask=1');
});

it('keeps a registered Ask alias unavailable after Beta is turned off', async () => {
  mocks.v8 = true;
  const routes = readerRoutes();
  mocks.v8 = false;
  router = createMemoryRouter(routes, {initialEntries: ['/read/book/laptop/ask']});
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Page not found"]')).toBeTruthy());
  expect(router.state.location.pathname).toBe('/read/book/laptop/ask');
  expect(mocks.view).not.toHaveBeenCalled();
});
