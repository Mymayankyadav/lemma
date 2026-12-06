import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import Page from '../../../src/features/reader/read/Page';
import type {LiveReadingBook} from '../../../src/features/reader/shared/liveReader';

const mocks = vi.hoisted(() => ({book: vi.fn(), section: vi.fn(), view: vi.fn(), resumePosition: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({authOwner: () => 'owner'}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/reader/read/ReaderFrame', () => ({default: ({children}: {children: ReactNode}) => <div>{children}</div>}));
vi.mock('../../../src/features/reader/read/ReadingView', () => ({default: ({section}: {section: {id: string}}) => {
  mocks.view(section.id);
  return <p data-section>{section.id}</p>;
}}));
vi.mock('../../../src/features/reader/shared/liveReader', () => ({liveReader: {
  book: mocks.book, section: mocks.section, resumeProgress: async () => {}, resumePosition: mocks.resumePosition, pdfUrl: async () => null,
}}));

const book: LiveReadingBook = {
  id: 'book', title: 'Book', returnTo: '/', pdf: false, pageCount: null, structureVersion: 1, progress: [],
  source: {filename: 'book.md', storage_path: null, outline: [], has_text: true, projects: null},
  sections: ['laptop', 'phone'].map((id, ord) => ({id, ord, parentId: null, kind: 'section', title: id, minutes: {}})),
  position: {sectionId: 'laptop', layer: 'original', anchor: {block: null, offset: 0, fraction: 0}, updatedAt: 10},
};
let host: HTMLDivElement, root: Root, client: QueryClient;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  mocks.book.mockReset();
  mocks.section.mockReset().mockResolvedValue({});
  mocks.view.mockReset();
  mocks.resumePosition.mockReset().mockResolvedValue(null);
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
  expect(mocks.resumePosition).toHaveBeenCalledExactlyOnceWith('book');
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
