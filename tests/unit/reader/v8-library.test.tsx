// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReaderLibraryRoute from '../../../src/features/reader/library/Page';
import {stageLibrary} from '../../../src/features/reader/library/lineImport';
import { libraryBooks, type LibraryData, type LibrarySource } from '../../../src/features/reader/library/model';

const mock = vi.hoisted(() => ({ load: vi.fn(), add: vi.fn(), prepare: vi.fn(), plans: vi.fn(),
  remove: vi.fn(), undo: vi.fn(), mark: vi.fn(), v8: true, line: false }));
vi.mock('../../../src/flags', () => ({ isFlagOn: (flag: string) => flag === 'reader' || flag === 'v8Look' && mock.v8 ||
  (flag === 'lineLook' || flag === 'fileIntake') && mock.line }));
vi.mock('../../../src/app/surfaceBeta', () => ({ useSurfaceBeta() {}, surfaceBetaEnabled: () => false, baseSurfaceMotionEnabled: () => false }));
vi.mock('../../../src/data/authBoundary', () => ({ authGeneration: () => 0, authOwner: () => 'owner', authSignedOut: () => false, onAccountChange: () => () => {} }));
vi.mock('../../../src/data/deviceSession', () => ({ readDeviceSession: () => ({ownerId:'owner',sessionId:'session'}), subscribeDeviceSession: () => () => {} }));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }));
vi.mock('../../../src/data', () => ({ getApi: () => ({ getSourceTranscriptionStats: async () => [] }) }));
vi.mock('../../../src/data/hooks', () => ({ useProjects: () => ({ data: [path] }) }));
vi.mock('../../../src/features/reader/library/data', () => ({ loadLibrary: mock.load, addToLibrary: mock.add,
  prepareExisting: mock.prepare, lastPath: () => null, rememberPath() {} }));
vi.mock('../../../src/features/reader/library/live', () => ({ liveLibraryPlans: mock.plans }));
vi.mock('../../../src/features/reader/library/libraryActions', () => ({ markLibraryBookDone: mock.mark,
  removeLibraryBook: mock.remove, undoLibraryRemoval: mock.undo }));

const path = { id: 'path', slug: 'topology', title: 'Topology' };
const source: LibrarySource = { id: 'book', projectId: path.id, path, title: 'Topology notes', short: 'notes',
  filename: 'notes.pdf', pageCount: 3, status: 'ready', hasText: true, outline: [], createdAt: '2026-12-05T00:00:00Z' };
const first = { id: 'first', sourceId: source.id, parentId: null, ord: 1, title: 'Open covers', kind: 'section', minutes: { original: 12 } };
const second = { ...first, id: 'second', ord: 2, title: 'Compactness', minutes: { original: 37 } };
const empty: LibraryData = { sources: [], sections: [], layers: [], positions: [], progress: [] };
const data: LibraryData = { ...empty, sources: [source], sections: [first, second],
  positions: [{ sourceId: source.id, sectionId: second.id, layer: 'original', readAt: '2026-12-06T00:00:00Z' }],
  progress: [{ sectionId: first.id, layer: 'original', state: 'done' }, { sectionId: second.id, layer: 'original', state: 'reading', secondsRead: 120 }],
  layers: [{ sectionId: second.id, layer: 'explained', author: 'claude', stale: false },
    { sectionId: second.id, layer: 'crash', author: 'claude', stale: true }] };

let host: HTMLDivElement, root: Root, client: QueryClient, router: ReturnType<typeof createMemoryRouter>;

async function open(pathname = '/read') {
  router = createMemoryRouter([
    { path: '/read', element: <ReaderLibraryRoute/> },
    { path: '/read/:book/:section?', element: <h1>Reading</h1> },
  ], { initialEntries: [pathname] });
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
}

function button(name: string) {
  const match = [...document.querySelectorAll<HTMLButtonElement>('button')].find(element =>
    (element.getAttribute('aria-label') ?? element.textContent?.trim()) === name);
  if (!match) throw new Error(`Missing button ${name}`);
  return match;
}

async function enter(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  mock.v8 = true;
  mock.line = false;
  mock.load.mockResolvedValue(data);
  mock.prepare.mockResolvedValue({ sourceId: source.id });
  mock.plans.mockResolvedValue([]);
  host = document.createElement('div');
  document.body.append(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  client.clear();
  host.remove();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('v8 Reader Library', () => {
  it('uses saved section minutes and reading state, and omits stale layers', async () => {
    const book = libraryBooks(data).books[0];
    expect(book.minutesLeft).toBe(35);
    expect(book.progress).toBe(50);
    expect(book.currentSection?.title).toBe('Compactness');
    expect([...book.written]).toEqual(['original', 'explained']);
    const older = libraryBooks({ ...data, sections: [{ ...first, minutes: undefined }] }).books[0];
    expect(older.minutesLeft).toBe(0);
    expect(libraryBooks({ ...empty, sources: [source] }).books[0].minutesLeft).toBeNull();

    await open();
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-time')?.textContent).toBe('~35 min left'));
    expect(host.querySelector('.reader-v8-book-layers')?.textContent).toBe('OriginalExplained');
    expect(host.querySelectorAll('main .v8-primary')).toHaveLength(1);
    const primary = host.querySelector('a.v8-primary')!;
    expect(primary.textContent).toBe('Resume reading');
    expect(primary.getAttribute('href')).toBe('/read/book');
  });

  it('takes the empty Library link draft into the import sheet and requires the Add tap', async () => {
    let loaded = empty;
    mock.load.mockImplementation(async () => loaded);
    mock.add.mockImplementation(async () => { loaded = data; return { sourceId: source.id }; });
    await open();
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-empty')).not.toBeNull());
    await enter(host.querySelector('.reader-v8-empty input')!, 'https://arxiv.org/abs/2411.04120');
    await act(async () => button('Add material').click());
    const dialog = host.querySelector('dialog[open]')!;
    expect(dialog.querySelector<HTMLInputElement>('input:not([type])')?.value).toBe('https://arxiv.org/abs/2411.04120');
    expect(dialog.querySelectorAll('.v8-primary')).toHaveLength(1);
    expect(mock.add).not.toHaveBeenCalled();
    await act(async () => button('Add and prepare').click());
    await vi.waitFor(() => expect(router.state.location.search).toBe('?book=book'));
    expect(mock.add).toHaveBeenCalledWith({ kind: 'arxiv', id: 'https://arxiv.org/abs/2411.04120', path }, expect.any(Function));
    expect(host.querySelector('dialog')).toBeNull();
    expect(host.querySelectorAll('main .v8-primary')).toHaveLength(1);
  });

  it('shows a pending scan action without opening or contacting Claude', async () => {
    const scan: LibraryData = { ...empty, sources: [{ ...source, hasText: false }],
      sections: [{ ...first, anchor: 'lemma:scanned-pdf:section:0:scan', minutes: { original: 0 } }] };
    mock.load.mockResolvedValue(scan);
    const external = vi.spyOn(window, 'open');
    await open('/read?book=book');
    await vi.waitFor(() => expect(host.textContent).toContain('Awaiting transcription'));
    const link = host.querySelector<HTMLAnchorElement>('a.v8-primary')!;
    expect(link.textContent).toBe('Transcribe with Claude');
    expect(new URL(link.href).searchParams.get('q')).toContain('source notes on the Path topology');
    expect(external).not.toHaveBeenCalled();
    expect(mock.prepare).not.toHaveBeenCalled();
    external.mockRestore();
  });

  it('puts a study plan for an upcoming exam above books and opens the saved plan', async () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    mock.plans.mockResolvedValue([{ id: 'plan', sourceId: source.id, endsAt: tomorrow, examDate: tomorrow, blocks: 3 }]);
    await open();
    await vi.waitFor(() => expect(host.textContent).toContain('3 blocks'));
    expect([...host.querySelectorAll('.reader-v8-books h2')].map(heading => heading.textContent)).toEqual(['Study plans', 'Your books']);
    await act(async () => host.querySelector<HTMLButtonElement>('section[aria-labelledby="reader-v8-plans"] .v8-list-main')!.click());
    expect(router.state.location.pathname + router.state.location.search).toBe('/read/book?plan=1&planId=plan');
  });

  it('marks a book done through the row menu and undoes a removal using its receipt', async () => {
    let loaded = data;
    mock.load.mockImplementation(async () => loaded);
    mock.mark.mockImplementation(async () => { loaded = { ...data, progress: [...data.progress.slice(0, 1), { ...data.progress[1], state: 'done' }] }; });
    mock.remove.mockImplementation(async () => { loaded = empty; return 137; });
    mock.undo.mockImplementation(async () => { loaded = data; });
    await open();
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-time')).not.toBeNull());
    await act(async () => button('Actions for Topology notes').click());
    await act(async () => button('Mark done').click());
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-time')?.textContent).toBe('Done'));
    expect(mock.mark).toHaveBeenCalledWith(expect.objectContaining({ source, unreadSections: [second] }), 'owner');
    await act(async () => button('Actions for Topology notes').click());
    await act(async () => button('Remove').click());
    expect(host.textContent).toContain('Book removed');
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-book-list')).toBeNull());
    await act(async () => button('Undo').click());
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-time')?.textContent).toBe('~35 min left'));
    expect(mock.remove).toHaveBeenCalledWith(source.id, 'owner');
    expect(mock.undo).toHaveBeenCalledWith(137, 'owner');
  });

  it('retains the inline import form and original book links with v8Look off', async () => {
    mock.v8 = false;
    await open();
    await vi.waitFor(() => expect(host.querySelector('.reader-book-row')?.getAttribute('href')).toBe('/read?book=book'));
    expect(host.textContent).toContain('Add something to read');
    expect(host.querySelector('.reader-v8-library')).toBeNull();
    expect(host.querySelector('dialog')).toBeNull();
  });

  it.each(['completed', 'pending'])('offers one primary Add action when every book is %s', async state => {
    mock.load.mockResolvedValue(state === 'completed'
      ? {...data, progress: [first, second].map(section => ({sectionId: section.id, layer: 'original', state: 'done'}))}
      : {...empty, sources: [{...source, hasText: false}]});
    await open();
    await vi.waitFor(() => expect(host.querySelector('.reader-v8-book-list')).not.toBeNull());
    const actions = host.querySelectorAll<HTMLButtonElement>('main .v8-primary');
    expect(actions).toHaveLength(1);
    expect(actions[0].textContent).toBe('Add reading material');
    await act(async () => actions[0].click());
    expect(host.querySelector('dialog[open]')?.textContent).toContain('Add reading material');
    expect(mock.add).not.toHaveBeenCalled();
  });
});


it('opens a staged line file without importing until the owner uses Add and prepare', async () => {
  mock.line=true;mock.v8=false;
  const file=new File(['local text'],'line-notes.pdf',{type:'application/pdf'});
  const staged=stageLibrary(file,'/p/'+path.slug);
  mock.add.mockResolvedValue({sourceId:source.id});
  await open();
  await act(async()=>{await router.navigate(staged.to,{state:staged.state});});
  expect(document.body.textContent).toContain('line-notes.pdf');
  expect(mock.add).not.toHaveBeenCalled();
  await act(async()=>button('Add and prepare').click());
  expect(mock.add).toHaveBeenCalledTimes(1);
  expect(mock.add.mock.calls[0][0]).toMatchObject({kind:'file',file,path});
});

it('requires a fresh pick after cancellation or expiry of a staged line file', async () => {
  mock.line=true;
  const staged=stageLibrary(new File(['local text'],'cancel-notes.pdf',{type:'application/pdf'}),'/');
  await open();await act(async()=>{await router.navigate(staged.to,{state:staged.state});});
  await act(async()=>button('Cancel').click());
  await act(async()=>{await router.navigate('/read');});
  await act(async()=>{await router.navigate(staged.to,{state:staged.state});});
  expect(document.body.textContent).toContain('Pick this file again.');
  expect(document.body.textContent).not.toContain('cancel-notes.pdf');
  expect(mock.add).not.toHaveBeenCalled();
});

it('rechecks expiry when the staged file is explicitly added', async () => {
  mock.line=true;
  const staged=stageLibrary(new File(['local text'],'expired-notes.pdf',{type:'application/pdf'}),'/');
  await open();await act(async()=>{await router.navigate(staged.to,{state:staged.state});});
  const clock=vi.spyOn(Date,'now').mockReturnValue(Date.now()+120_001);
  try{
    await act(async()=>button('Add and prepare').click());
    expect(document.body.textContent).toContain('Pick this file again.');
    expect(mock.add).not.toHaveBeenCalled();
  }finally{clock.mockRestore();}
});
