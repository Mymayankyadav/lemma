// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {setBrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import {useReadAlong} from '../../../src/features/reader/ask/useReadAlong';
import ReadingView from '../../../src/features/reader/read/ReadingView';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import {indexSections, type ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {fakeBrowserHost} from '../platform/fakeBrowserHost';

const pdfjs = vi.hoisted(() => ({load: vi.fn(), annotations: vi.fn()}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument: pdfjs.load,
  GlobalWorkerOptions: {},
  AnnotationType: {LINK: 2},
  TextLayer: class {
    container: HTMLElement;
    constructor({container}: {container: HTMLElement}) {this.container = container;}
    async render() {const span = document.createElement('span'); span.textContent = '10.1234/abc(42)'; this.container.append(span);}
    cancel() {}
  },
}));

const selection = 'field & ring';
const referenceUrl = 'https://example.invalid/proof';
const doi = '10.1234/abc(42)';
const doiUrl = 'https://doi.org/' + doi;
const book: ReaderBook = {id: 'book', title: 'Algebra', returnTo: '/read', pdf: false, structureVersion: 1,
  pageCount: null, position: null, progress: [], sections: [
    {id: 'section', parentId: null, ord: 0, kind: 'section', title: 'Rings', minutes: {}},
  ]};
const section = book.sections[0];
const index = indexSections(book.sections);
const content: SectionContent = {
  original: {macros: {}, assets: {}, figures: new Map(), unplacedFigures: [], blocks: [
    {type: 'paragraph', id: 'context', content: [{type: 'text', text: 'Before ' + selection + ' after. '},
      {type: 'reference', key: 'theorem', style: 'ref', text: 'Local theorem'}, {type: 'text', text: ' and '},
      {type: 'link', href: referenceUrl, content: [{type: 'text', text: 'External reference'}]},
      {type: 'text', text: ' (doi:' + doi + ').'},
    ]},
    {type: 'theorem', id: 'theorem', kind: 'theorem', number: '1', blocks: [
      {type: 'paragraph', id: 'theorem-text', content: [{type: 'text', text: 'Here is a theorem in this book.'}]},
    ]},
  ]},
  references: {names: new Map([['theorem', {sectionId: section.id, anchor: 'theorem'}]]), sections: new Map()},
};

const save = async () => {};
function ReaderFixture({pdf}: {pdf: boolean}) {
  const sharing = useReadAlong('fixture-reader', book.id);
  return <ReadingView book={pdf ? {...book, pdf, pageCount: 1} : book} ownerId="fixture-reader" section={section} layer="original" content={content} index={index}
    openPdf={pdf} restore={null} error={false} retry={() => {}} sharing={sharing} loadPdf={loadPdf}
    loadSection={async () => content} savePosition={save} saveProgress={save}/>;
}
const loadPdf = async () => 'https://example.invalid/book.pdf';

let host: HTMLDivElement, root: Root, client: QueryClient;
const dialogMethods = ['showModal', 'close'] as const;
const originalMethods = dialogMethods.map(method => Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method));
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', (media: string) => ({media, matches: false, addEventListener: () => {}, removeEventListener: () => {}}));
  vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
  for (const method of dialogMethods) Object.defineProperty(HTMLDialogElement.prototype, method, {configurable: true,
    value(this: HTMLDialogElement) {this.open = method === 'showModal';}});
  window.history.replaceState(null, '', '/lemma/?flags=reader,miniBrowser,-browserLinks');
  client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.getSelection()?.removeAllRanges();
  host.remove();
  client.clear();
  localStorage.clear();
  dialogMethods.forEach((method, index) => {
    const original = originalMethods[index];
    if (original) Object.defineProperty(HTMLDialogElement.prototype, method, original);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const render = (pdf = false) => act(async () => root.render(<QueryClientProvider client={client}>
  <MemoryRouter initialEntries={['/read/book/section']}><ReaderFixture pdf={pdf}/></MemoryRouter>
</QueryClientProvider>));
const link = (label: string) => [...host.querySelectorAll('a')].find(anchor => anchor.textContent === label);
const click = (element: HTMLElement) => act(async () => element.click());

async function selectQuote() {
  await act(async () => {
    const text = host.querySelector('[data-reader-block="context"] p')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 'Before '.length);
    range.setEnd(text, 'Before '.length + selection.length);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  expect(host.querySelector('[aria-label="Selected passage actions"]')).toBeTruthy();
}

it('opens only the selected phrase, external references, and DOIs in the dock from the Reader', async () => {
  const bridge = fakeBrowserHost();
  await render();
  await selectQuote();
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  await click(link('Look up')!);
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {
    url: 'https://www.google.com/search?q=field+%26+ring', mode: 'dock', from: 'reader',
  });
  expect(document.getSelection()!.rangeCount).toBe(0);
  await click(link('External reference')!);
  expect(bridge.nativePromise).toHaveBeenLastCalledWith('LemmaLife', 'browserPeek', {url: referenceUrl, mode: 'dock', from: 'reader'});
  const doiLink = link('doi:' + doi)!;
  expect(doiLink.href).toBe(doiUrl);
  expect(doiLink.nextSibling?.textContent).toBe(').');
  await click(doiLink);
  expect(bridge.nativePromise).toHaveBeenLastCalledWith('LemmaLife', 'browserPeek', {url: doiUrl, mode: 'dock', from: 'reader'});
  await click(link('Local theorem')!);
  expect(host.querySelector('dialog[open]')?.textContent).toContain('Here is a theorem in this book.');
  expect(bridge.nativePromise).toHaveBeenCalledTimes(3);
});

it.each([true, false])('preserves the v8 Reader toolbar with the mini browser enabled=%s', async enabled => {
  window.history.replaceState(null, '', `/lemma/?flags=reader,v8Look,${enabled ? 'miniBrowser' : '-miniBrowser'},-browserLinks`);
  const bridge = fakeBrowserHost();
  await render();
  await selectQuote();
  const lookup = link('Look up')!;
  expect(lookup.closest('.reader-v8-selection-toolbar')).toBeTruthy();
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  if (enabled) {
    await click(lookup);
    expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {
      url: 'https://www.google.com/search?q=field+%26+ring', mode: 'dock', from: 'reader',
    });
    expect(document.getSelection()!.rangeCount).toBe(0);
  } else {
    expect(lookup.href).toBe('https://en.wikipedia.org/w/index.php?search=field+%26+ring');
    lookup.addEventListener('click', event => event.preventDefault(), {once: true});
    await click(lookup);
    expect(bridge.nativePromise).not.toHaveBeenCalled();
  }
});

it.each(['flag off', 'web', 'ios'])('preserves old Reader controls and links when the mini browser is unavailable (%s)', async variant => {
  if (variant === 'flag off') window.history.replaceState(null, '', '/lemma/?flags=reader,-miniBrowser,browserLinks');
  const bridge = fakeBrowserHost({platform: variant === 'flag off' ? 'android' : variant});
  await render();
  await selectQuote();
  expect(link('Look up')).toBeUndefined();
  expect(link('doi:' + doi)).toBeUndefined();
  const reference = link('External reference')!;
  let handled: boolean | undefined;
  document.addEventListener('click', event => {handled = event.defaultPrevented; event.preventDefault();}, {once: true});
  await click(reference);
  expect(handled).toBe(false);
  expect(reference.href).toBe(referenceUrl);
  expect(bridge.nativePromise).not.toHaveBeenCalled();
});

it('honours Ask each time in the standalone Reader shell', async () => {
  setBrowserLinkPreference('ask');
  const bridge = fakeBrowserHost();
  await render();
  await click(link('External reference')!);
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  const prompt = document.querySelector('dialog[open], [role="dialog"]')!;
  expect(prompt.textContent).toContain('Open link in');
  const full = [...prompt.querySelectorAll('button')].find(button => button.textContent === 'Full browser')!;
  await click(full);
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url: referenceUrl});
});

async function renderOriginalPage() {
  pdfjs.load.mockReturnValue({destroy: async () => {}, promise: Promise.resolve({
    numPages: 1, fingerprints: ['sample'], getPage: async () => ({
      getAnnotations: pdfjs.annotations,
      getViewport: ({scale}: {scale: number}) => ({scale, width: 360 * scale, height: 500 * scale,
        rotation: 0, userUnit: 1, convertToViewportPoint: (x: number, y: number) => [x * scale, (500 - y) * scale]}),
      render: () => ({promise: Promise.resolve(), cancel() {}}),
      streamTextContent() {},
    }),
  })});
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
  await render(true);
  await vi.waitFor(async () => {
    await act(async () => {await vi.dynamicImportSettled();});
    expect(host.querySelector('dialog[open] .reader-pdf-page canvas')).toBeTruthy();
  });
}

function pendingPeekDiscovery() {
  const bridge = fakeBrowserHost({methods: ['browserPeek']});
  let resolve!: (capabilities: unknown) => void;
  bridge.capabilities.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
  return () => act(async () => resolve({
    ok: true, bridgeVersion: 4, enabled: true,
    capabilities: {miniBrowser: {available: true, permission: 'not-needed'}},
  }));
}

function selectDoi(container: Element) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const offset = node.textContent!.indexOf(doi);
    if (offset < 0) continue;
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + doi.length);
    const selected = document.getSelection()!;
    selected.removeAllRanges();
    selected.addRange(range);
    expect(selected.toString()).toBe(doi);
    return selected;
  }
  throw new Error('Missing DOI text');
}

it('keeps the selected bare DOI when peek-only discovery enables its Reader link', async () => {
  const finish = pendingPeekDiscovery();
  await render();
  const paragraph = host.querySelector('[data-reader-block="context"] p')!;
  expect(paragraph.querySelector('a[href="' + doiUrl + '"]')).toBeNull();
  const selected = selectDoi(paragraph);
  await finish();
  expect(link('doi:' + doi)?.href).toBe(doiUrl);
  expect(selected.toString()).toBe(doi);
});

it('keeps the original PDF text selection when peek-only discovery adds annotations', async () => {
  const finish = pendingPeekDiscovery();
  pdfjs.annotations.mockResolvedValue([{annotationType: 2, rect: [12, 30, 120, 42], url: doiUrl}]);
  await renderOriginalPage();
  const layer = host.querySelector('dialog[open] .textLayer')!;
  expect(host.querySelector('.reader-pdf-web-link')).toBeNull();
  const selected = selectDoi(layer);
  await finish();
  expect(host.querySelector<HTMLAnchorElement>('.reader-pdf-web-link')?.href).toBe(doiUrl);
  expect(selected.toString()).toBe(doi);
  expect(host.querySelector('dialog[open] .textLayer')).toBe(layer);
});

it.each([false, true])('opens safe original PDF link annotations according to the flag (enabled=%s)', async enabled => {
  if (!enabled) window.history.replaceState(null, '', '/lemma/?flags=reader,-miniBrowser,browserLinks');
  const bridge = fakeBrowserHost();
  const rect = [12, 30, 120, 42];
  const annotation = {annotationType: 2, rect};
  pdfjs.annotations.mockResolvedValue([
    {...annotation, url: doiUrl, overlaidText: 'Paper DOI'},
    {...annotation, url: 'javascript:alert(1)'},
    {...annotation, url: 'https://person:secret@example.invalid/'},
    {...annotation, dest: 'another page'},
    {...annotation, url: referenceUrl, rect: [0, 0, 3, 0]},
  ]);
  await renderOriginalPage();
  const targets = host.querySelectorAll<HTMLAnchorElement>('.reader-pdf-page a');
  if (!enabled) {
    expect(targets).toHaveLength(0);
    expect(pdfjs.annotations).not.toHaveBeenCalled();
    return;
  }
  expect(pdfjs.annotations).toHaveBeenCalledExactlyOnceWith({intent: 'display'});
  expect(targets).toHaveLength(1);
  expect(targets[0].href).toBe(doiUrl);
  expect(targets[0].getAttribute('aria-label')).toBe('Paper DOI');
  expect([targets[0].style.left, targets[0].style.top, targets[0].style.height]).toEqual(['12px', '458px', '12px']);
  // Link affordances cannot cover the PDF's selectable spans in pointer hit testing.
  expect(targets[0].style.pointerEvents).toBe('none');
  const frame = targets[0].closest<HTMLElement>('.reader-pdf-page')!;
  const text = frame.querySelector<HTMLElement>('.textLayer span')!;
  expect(text.textContent).toBe('10.1234/abc(42)');
  vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({left: 0, top: 0, width: 360, height: 500} as DOMRect);
  const range = document.createRange(); range.selectNodeContents(text);
  document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(range);
  await act(async () => text.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 20, clientY: 460})));
  expect(document.getSelection()!.toString()).toBe('10.1234/abc(42)');
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  document.getSelection()!.removeAllRanges();
  await act(async () => text.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, button: 0, detail: 1, clientX: 20, clientY: 460})));
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {url: doiUrl, mode: 'dock', from: 'reader'});
  await click(targets[0]);
  expect(bridge.nativePromise).toHaveBeenCalledTimes(2);
});
