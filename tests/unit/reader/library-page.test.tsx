// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import ReaderLibraryRoute from '../../../src/features/reader/library/Page';
import type { AddRequest } from '../../../src/features/reader/library/AddBook';
import type { LibraryData } from '../../../src/features/reader/library/model';

const mock = vi.hoisted(() => ({ load: vi.fn(), add: vi.fn(), prepare: vi.fn() }));
vi.mock('../../../src/app/surfaceBeta', () => ({ useSurfaceBeta() {} }));
vi.mock('../../../src/features/reader/library/entry', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/features/reader/library/entry')>(), readerEnabled: () => true,
}));
vi.mock('../../../src/data/authBoundary', () => ({ authGeneration: () => 0, authOwner: () => 'owner', onAccountChange: () => () => {} }));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }));
vi.mock('../../../src/data', () => ({ getApi: () => ({ getSourceTranscriptionStats: async () => [] }) }));
vi.mock('../../../src/data/hooks', () => ({ useProjects: () => ({ data: [] }) }));
vi.mock('../../../src/features/reader/library/data', () => ({ loadLibrary: mock.load, addToLibrary: mock.add,
  prepareExisting: mock.prepare, lastPath: () => null, rememberPath() {} }));
vi.mock('../../../src/features/reader/library/AddBook', () => ({ AddBook: ({ onAdd }: { onAdd: (request: AddRequest) => void }) =>
  <button onClick={() => onAdd({ kind: 'photos', path: { id: 'path', slug: 'logic', title: 'Logic' },
    captureId: 'capture', files: [new File(['fixture'], 'page.jpg', { type: 'image/jpeg' })] })}>Import photos</button> }));

it.each(['immediate', 'deferred'])('keeps the live photo handoff after %s selection and refreshing the stamped book', async navigation => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host), client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  let data: LibraryData = { sources: [], sections: [], layers: [], progress: [], positions: [] };
  const photoChat = 'https://claude.ai/new?q=Transcribe+these+photos';
  let releaseSelection!: () => void;
  const heldSelection = new Promise<null>(resolve => { releaseSelection = () => resolve(null); });
  const router = createMemoryRouter([{ path: '/read', element: <ReaderLibraryRoute/>, loader: ({ request }) => {
    if (navigation === 'deferred' && new URL(request.url).searchParams.get('book') === 'photos') return heldSelection;
    return null;
  } }], { initialEntries: ['/read'] });
  mock.load.mockImplementation(async () => data);
  mock.prepare.mockResolvedValue({ sourceId: 'photos', transcription: true });
  mock.add.mockImplementation(async () => {
    data = { ...data, sources: [{ id: 'photos', projectId: 'path', path: { id: 'path', slug: 'logic', title: 'Logic' },
      title: 'Photos of pages', short: 'photos', filename: 'photos.pdf', pageCount: 1, hasText: false, status: 'ready',
      outline: [], createdAt: '2026-12-05T00:00:00Z' }], sections: [{ id: 'original', sourceId: 'photos', parentId: null,
      ord: 0, kind: 'section', title: 'Original pages',
      anchor: `lemma:prepared:0:10000000-0000-4000-8000-000000000001:${'a'.repeat(64)}:lemma:scanned-pdf:section:0:original` }] };
    return { sourceId: 'photos', transcription: true, photoChat };
  });
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await vi.waitFor(() => expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Import photos')).toBe(true));
    const importButton = [...host.querySelectorAll('button')].find(button => button.textContent === 'Import photos')!;
    await act(async () => {
      importButton.click();
      if (navigation === 'deferred') await vi.waitFor(() => expect(router.state.navigation.location?.search).toBe('?book=photos'));
    });
    if (navigation === 'deferred') {
      expect(router.state.location.search).toBe('');
      expect(router.state.navigation.location?.search).toBe('?book=photos');
      // The completed import remounted AddBook while the old URL was still committed.
      expect(importButton.isConnected).toBe(false);
      expect(mock.prepare).not.toHaveBeenCalled();
      await act(async () => releaseSelection());
    }
    await vi.waitFor(() => expect(host.querySelector<HTMLAnchorElement>('a[href^="https://claude.ai/"]')?.href).toBe(photoChat));
    expect(host.querySelector<HTMLAnchorElement>('a.reader-book-row')?.getAttribute('href')).toBe('/read?book=photos');
    await act(async () => client.invalidateQueries({ queryKey: ['reader-library'] }));
    expect(host.querySelector<HTMLAnchorElement>('a[href^="https://claude.ai/"]')?.textContent).toBe('Open Claude to transcribe');
    expect(mock.prepare).not.toHaveBeenCalled();
  } finally {
    releaseSelection();
    await act(async () => root.unmount());
    router.dispose();
    client.clear(); host.remove();
    if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.resetAllMocks();
  }
});

it('verifies a selected book whose only preparation marker is on a retired chapter', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host), client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const scroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const source = { id: 'notes', projectId: 'path', path: { id: 'path', slug: 'logic', title: 'Logic' },
    title: 'Notes', short: 'notes', filename: 'notes.md', pageCount: 1, hasText: true, status: 'ready' as const,
    outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const data: LibraryData = { sources: [source], sections: [{ id: 'retained', sourceId: source.id, parentId: null,
    ord: 0, kind: 'section', title: 'Foundations', anchor: 'foundations' }], layers: [], progress: [], positions: [],
    preparationAnchors: [{ sourceId: source.id, anchor: 'lemma:prepared:73:10000000-0000-4000-8000-000000000001:' + 'a'.repeat(64) + ':mistaken' }] };
  mock.load.mockResolvedValue(data);
  mock.prepare.mockResolvedValue({ sourceId: source.id });
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/read?book=notes']}>
      <ReaderLibraryRoute/>
    </MemoryRouter></QueryClientProvider>));
    await vi.waitFor(() => expect(mock.prepare).toHaveBeenCalledOnce());
    expect(host.querySelector<HTMLAnchorElement>('a.reader-book-row')?.getAttribute('href')).toBe('/read?book=notes');
    expect(mock.prepare.mock.calls[0][0]).toEqual(source);
    await act(async () => client.invalidateQueries({ queryKey: ['reader-library'] }));
    expect(mock.prepare).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain('Mistaken Heading');
  } finally {
    await act(async () => root.unmount());
    client.clear(); host.remove();
    if (scroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.resetAllMocks();
  }
});
