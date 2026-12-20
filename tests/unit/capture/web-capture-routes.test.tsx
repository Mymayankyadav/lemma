import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {DemoAdapter} from '../../../src/data/demo/adapter';
import {getQuickCaptureApi, setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import CardPage from '../../../src/features/cards/Page';
import CardsV7 from '../../../src/features/cards/v7/CardsV7';
import NewQuoteNote from '../../../src/features/capture/NewQuoteNote';

vi.mock('../../../src/ui/Toast', () => ({useToast: () => () => {}}));
let host: HTMLDivElement, root: Root, cache: QueryClient, router: ReturnType<typeof createMemoryRouter>;
const title = 'Reading α & β';
const source = 'https://example.org/book?q=a%2Bb&ref=2#page-4';
const front = 'Why does α + β work?';
const back = 'The two parts add.\n\nPage: ' + title + '\nSource: ' + source;
const cardQuery = new URLSearchParams({new: '1', front, back: 'The two parts add.', title, source, q: 'Keep'});
const noteQuery = new URLSearchParams({text: 'A quote + its context.', title, source});
const noteBody = 'A quote + its context.\n\nPage: ' + title + '\nSource: ' + source;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
  sessionStorage.clear();
  setQuickCaptureApiForTests(null);
});
afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  cache.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  setQuickCaptureApiForTests(null);
  history.replaceState(null, '', '/');
});

async function open(entry: string, flags: string, v7Cards = false) {
  history.replaceState(null, '', '/?demo=1&flags=' + flags + '#' + entry);
  router = createMemoryRouter([
    {path: '/cards', Component: v7Cards ? CardsV7 : CardPage},
    {path: '/notes/new', Component: NewQuoteNote},
    {path: '*', Component: () => <p>Destination</p>},
  ], {initialEntries: [entry]});
  await act(async () => root.render(<QueryClientProvider client={cache}><RouterProvider router={router}/></QueryClientProvider>));
}

function editorFields() {return Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea'));}
function button(text: string) {
  const item = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);
  expect(item, text).toBeDefined();
  return item!;
}
async function edit(field: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

async function chooseCardPath() {
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label^="Path: "]')!.click());
  const choice = Array.from(document.querySelectorAll('label.v7-radio-row')).find(label => label.textContent === 'Real Analysis');
  expect(choice).toBeDefined();
  await act(async () => choice!.querySelector('input')!.click());
}

it.each(['v7', 'v6', 'legacy'])('opens an unsaved draft in the active %s card editor and stores the confirmed citation', async shell => {
  const create = vi.spyOn(DemoAdapter.prototype, 'createNote');
  const flags = shell === 'v7' ? 'v7Shell' : shell === 'v6' ? '-v7Shell,v6Shell' : '-v7Shell,-v6Shell';
  await open('/cards?' + cardQuery, flags, shell === 'v7');
  await vi.waitFor(() => expect(editorFields().map(el => el.value)).toEqual([front, back]));
  expect(create).not.toHaveBeenCalled();
  await edit(editorFields()[0], 'Edited in ' + shell);
  await act(async () => {await cache.invalidateQueries({queryKey: ['projects']});});
  expect(editorFields()[0].value).toBe('Edited in ' + shell);
  if (shell === 'v7') {
    await chooseCardPath();
  } else {
    const path = Array.from(document.querySelectorAll<HTMLSelectElement>('form select')).find(select => Array.from(select.options).some(opt => opt.text === 'Real Analysis'));
    expect(path).toBeDefined();
    await act(async () => {
      path!.value = Array.from(path!.options).find(opt => opt.text === 'Real Analysis')!.value;
      path!.dispatchEvent(new Event('change', {bubbles: true}));
    });
  }
  expect(create).not.toHaveBeenCalled();
  await edit(editorFields()[1], '🌿'.repeat(3001));
  expect(document.body.textContent).toContain('including its citation, to 3,000 characters');
  await act(async () => button('Create card').click());
  expect(create).not.toHaveBeenCalled();
  await edit(editorFields()[1], back);
  await act(async () => button('Create card').click());
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/cards\/\d+$/));
  expect(create).toHaveBeenCalledOnce();
  const saved = await new DemoAdapter({authoredCardStorage: sessionStorage}).getCard(Number(router.state.location.pathname.split('/').pop()));
  expect(saved.note.front).toBe('Edited in ' + shell);
  expect(saved.note.back).toBe(back);
});

it('replaces the draft when a second card link arrives, and cancelling clears capture fields while preserving filters', async () => {
  const create = vi.spyOn(DemoAdapter.prototype, 'createNote');
  await open('/cards?' + cardQuery, 'v7Shell', true);
  await vi.waitFor(() => expect(editorFields()[0]?.value).toBe(front));
  await edit(editorFields()[0], 'An unsaved edit');
  await act(async () => {await router.navigate('/cards?new=1&front=Second&q=Keep');});
  expect(editorFields().map(el => el.value)).toEqual(['Second', '']);
  const close = document.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  expect(close).not.toBeNull();
  await act(async () => close!.click());
  await vi.waitFor(() => expect(router.state.location.search).toBe('?q=Keep'));
  expect(create).not.toHaveBeenCalled();
});

it('keeps a newer draft visible when an earlier owner-confirmed save finishes', async () => {
  let finish!: (value: {noteNo: number}) => void;
  const create = vi.spyOn(DemoAdapter.prototype, 'createNote')
    .mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
  await open('/cards?' + cardQuery, 'v7Shell', true);
  await vi.waitFor(() => expect(editorFields()[0]?.value).toBe(front));
  await chooseCardPath();
  await act(async () => button('Create card').click());
  expect(create).toHaveBeenCalledOnce();
  await act(async () => {await router.navigate('/cards?new=1&front=New+capture');});
  await act(async () => finish({noteNo: 8080}));
  expect(router.state.location.pathname).toBe('/cards');
  expect(editorFields()[0]?.value).toBe('New capture');
  expect(create).toHaveBeenCalledOnce();
});

it.each([
  ['v7Shell,v8Look,osNav,-captureMenu', '/more/notebook'],
  ['v7Shell,-v8Look,-osNav,captureMenu', '/'],
])('opens a quote in the existing quick-note editor with %s, writes only on Save and reopens the stored body', async (flags, destination) => {
  await open('/notes/new?' + noteQuery, flags);
  const api = getQuickCaptureApi();
  await vi.waitFor(() => expect(editorFields()[0]?.value).toBe(noteBody));
  expect((await api.listOpen()).total).toBe(0);
  const edited = noteBody.replace('A quote', 'Edited quote');
  await edit(editorFields()[0], edited);
  expect((await api.listOpen()).total).toBe(0);
  await act(async () => button('Save').click());
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(destination));
  setQuickCaptureApiForTests(null);
  const result = await getQuickCaptureApi().listOpen();
  expect(result.total).toBe(1);
  expect(result.items[0].body).toBe(edited);
});

it('opens a second quote without saving the first draft or retrying unrelated background writes', async () => {
  history.replaceState(null, '', '/?demo=1');
  const api = getQuickCaptureApi();
  const save = vi.spyOn(api, 'save'), discard = vi.spyOn(api, 'discard'), cleanup = vi.spyOn(api, 'retryCleanup');
  await open('/notes/new?' + noteQuery, 'v7Shell,captureMenu');
  await vi.waitFor(() => expect(editorFields()[0]?.value).toBe(noteBody));
  await edit(editorFields()[0], 'An unsaved note');
  await act(async () => {await router.navigate('/notes/new?text=Second&source=javascript%3Aalert');});
  await vi.waitFor(() => expect(editorFields()[0]?.value).toBe('Second'));
  expect(document.body.textContent).toContain('source was omitted');
  await act(async () => {await router.navigate('/');});
  expect(save).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  expect(cleanup).not.toHaveBeenCalled();
  expect((await api.listOpen()).total).toBe(0);
});

it('keeps quick notes unavailable when both existing entry points are off', async () => {
  await open('/notes/new?' + noteQuery, 'v7Shell,-v8Look,-osNav,-captureMenu');
  expect(host.textContent).toContain('Quick notes are unavailable');
  expect(editorFields()).toHaveLength(0);
  expect((await getQuickCaptureApi().listOpen()).total).toBe(0);
});
