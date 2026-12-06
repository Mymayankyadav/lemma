import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import Page from '../../../src/features/reader/read/Page';
import type {LiveReadingBook} from '../../../src/features/reader/shared/liveReader';
import type {ReadingPosition, ProgressChange} from '../../../src/features/reader/shared/readingModel';

const mocks = vi.hoisted(() => ({book: vi.fn(), section: vi.fn(), view: vi.fn(), resumePosition: vi.fn(), resumeProgress: vi.fn(),
  savePosition: vi.fn(), saveProgress: vi.fn(), owner: 'owner', flushOnUnmount: false}));
vi.mock(import('../../../src/data/authBoundary'), async importOriginal => ({
  ...await importOriginal(),
  authOwner: () => mocks.owner,
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/reader/read/ReaderFrame', () => ({default: ({children}: {children: ReactNode}) => <div>{children}</div>}));
vi.mock('../../../src/features/reader/read/ReadingView', async () => {
  const {useLayoutEffect} = await import('react');
  return {default: ({section, savePosition, saveProgress}: {section: {id: string};
    savePosition: (position: ReadingPosition) => Promise<void>; saveProgress: (change: ProgressChange) => Promise<void>;
  }) => {
    mocks.view(section.id);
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
