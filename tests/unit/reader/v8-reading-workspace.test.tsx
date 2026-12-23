import {act, type ComponentProps} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {SnackbarProvider} from '../../../src/ui/v8';
import ReadingView from '../../../src/features/reader/read/ReadingView';
import {indexSections, type ReaderBook} from '../../../src/features/reader/shared/readingModel';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import type {ReadAlong} from '../../../src/features/reader/ask/useReadAlong';
import {defaultReaderDisplay, readReaderDisplay, READER_DISPLAY_KEY} from '../../../src/features/reader/read/ReaderDisplay';
import {nextChromeState} from '../../../src/features/reader/read/useReaderChrome';
import {legacyAskTarget} from '../../../src/features/reader/read/routes';

const boundary = vi.hoisted(() => ({v8: true, wide: false, loadingPdfPage: 0,
  ask: vi.fn(), read: vi.fn(async () => []), marks: vi.fn(async () => [])}));
vi.mock('../../../src/flags', async original => ({...await original<typeof import('../../../src/flags')>(),
  isFlagOn: (flag: string) => flag === 'v8Look' ? boundary.v8 : flag === 'reader',
}));
vi.mock('../../../src/features/reader/ask/readerApi', async original => ({
  ...await original<typeof import('../../../src/features/reader/ask/readerApi')>(), askTurn: boundary.ask, readThread: boundary.read,
}));
vi.mock('../../../src/features/reader/tools/markStore', async original => ({
  ...await original<typeof import('../../../src/features/reader/tools/markStore')>(), listBookMarks: boundary.marks,
}));
vi.mock('../../../src/features/reader/tools/readerSearchApi', async original => ({
  ...await original<typeof import('../../../src/features/reader/tools/readerSearchApi')>(), readerSearchOwner: () => null,
}));
vi.mock('../../../src/features/reader/read/PdfOriginal', async () => {
  const {useEffect, useRef} = await import('react');
  return {default: ({onReady, onPage, page}: {
    onReady: (frame: HTMLElement, page: number) => (() => void); onPage?: (page: number) => void; page: number;
  }) => {
    const frame = useRef<HTMLDivElement>(null);
    const painted = page !== boundary.loadingPdfPage;
    useEffect(() => painted ? onReady(frame.current!, page) : undefined, [onReady, page, painted]);
    return <><div className="reader-pdf-bar"><button type="button" onClick={() => onPage?.(page + 1)}>Next page</button></div>
      {painted ? <div ref={frame} className="fixture-pdf-frame reader-pdf-page">
        <div className="textLayer" aria-label={`Selectable text for PDF page ${page}`} data-reader-passage="original" data-reader-page={page}>
          <p>A compact set has a finite subcover.</p>
        </div>
      </div> : <p role="status">Loading page {page}…</p>}</>;
  }};
});

const section = {id: 'section', parentId: null, ord: 1, title: 'Winding number', kind: 'section', label: '1.2', minutes: {original: 3}};
const book: ReaderBook = {id: 'book', title: 'Complex Analysis', returnTo: '/read', pdf: false, pageCount: null,
  structureVersion: 1, progress: [], position: null, sections: [section]};
const content: SectionContent = {references: {names: new Map(), sections: new Map()}, original: {
  blocks: [{type: 'paragraph', id: 'paragraph', content: [{type: 'text', text: 'The winding number is locally constant.'}]}],
  assets: {}, macros: {}, figures: new Map(), unplacedFigures: [],
}};
const sharing: ReadAlong = {
  attached: true, canStart: false, canStop: true, activity: [], activityError: false, busy: null, error: '', needsEnable: false,
  restoring: false, refreshError: false, handoff: undefined, phase: 'listening', code: undefined, chatUrl: undefined, undoing: undefined,
  start: async () => {}, enableAndStart: async () => {}, openChat: async () => {}, focusChat: () => false,
  stop: async () => {}, undo: async () => {}, retry: () => {},
};
let host: HTMLDivElement, root: Root, client: QueryClient;
const rangeBounds = Object.getOwnPropertyDescriptor(Range.prototype, 'getBoundingClientRect');

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {observe() {} unobserve() {} disconnect() {}});
  vi.stubGlobal('matchMedia', (query: string) => ({matches: query.includes('900') && boundary.wide, media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true}));
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {configurable: true, value: function (this: HTMLDialogElement) {this.open = true;}},
    close: {configurable: true, value: function (this: HTMLDialogElement) {this.open = false;}},
  });
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {configurable: true, value: () => new DOMRect(0, 400, 80, 20)});
  boundary.v8 = true; boundary.wide = false; boundary.loadingPdfPage = 0;
  boundary.ask.mockReset().mockResolvedValue(1);
  localStorage.clear(); sessionStorage.clear(); publishAuth({id: 'owner'});
  client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  client?.clear(); host?.remove(); publishAuth(null); document.getSelection()?.removeAllRanges();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  vi.useRealTimers();
  if (rangeBounds) Object.defineProperty(Range.prototype, 'getBoundingClientRect', rangeBounds);
  else Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
});

async function render(overrides: Partial<ComponentProps<typeof ReadingView>> = {}) {
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
    <ReadingView ownerId="owner" book={book} index={indexSections(book.sections)} section={section} layer="original"
      sharing={sharing} content={content} restore={null} openPdf={false} error={false} retry={() => {}}
      loadPdf={async () => null} loadSection={async () => content} savePosition={async () => {}} saveProgress={async () => {}}
      {...overrides}/>
  </SnackbarProvider></MemoryRouter></QueryClientProvider>));
}
const button = (text: string, scope: ParentNode = host) => [...scope.querySelectorAll<HTMLButtonElement>('button')].find(row => row.textContent === text)!;
const scroller = () => host.querySelector<HTMLDivElement>('.reader-section-scroll')!;

it('tracks the legacy wide Original text pane beside an unwritten Crash layer', async () => {
  boundary.v8 = false; boundary.wide = true;
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const pane = this.closest<HTMLElement>('.reader-original-pane');
    return new DOMRect(0, this.hasAttribute('data-reader-block') ? -(pane?.scrollTop ?? 0) : 0, 300, 400);
  });
  const savePosition = vi.fn(async () => {});
  await render({layer: 'crash', savePosition});
  const original = host.querySelector<HTMLElement>('.reader-original-pane')!;
  Object.defineProperties(original, {scrollHeight: {value: 1000}, clientHeight: {value: 400}});
  await act(async () => {
    original.scrollTop = 160;
    original.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(savePosition).toHaveBeenCalledWith(expect.objectContaining({layer: 'crash',
    anchor: expect.objectContaining({originalText: true, quote: expect.objectContaining({exact: expect.any(String)})})}));
});

it('credits the legacy wide PDF pane instead of a written Explained layer', async () => {
  boundary.v8 = false; boundary.wide = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  const saveProgress = vi.fn(async () => {});
  const explained = {...content.original, citations: [], claude: false, writtenAt: null};
  await render({book: {...book, pdf: true}, layer: 'explained', content: {...content, explained}, saveProgress});
  const original = host.querySelector<HTMLElement>('.reader-original-pane')!;
  const frame = original.querySelector<HTMLElement>('.fixture-pdf-frame')!;
  original.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  frame.getBoundingClientRect = () => new DOMRect(0, -original.scrollTop, 300, 2000);
  await act(async () => {
    original.scrollTop = 300;
    original.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(saveProgress.mock.calls).toEqual([[{sectionId: section.id, layer: 'original', seconds: 10, finished: false}]]);
});

it('returns time to the visible Explained layer after closing the wide Original PDF', async () => {
  boundary.wide = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  const saveProgress = vi.fn(async () => {});
  const explained = {...content.original, citations: [], claude: false, writtenAt: null};
  await render({book: {...book, pdf: true}, layer: 'explained', openPdf: true, content: {...content, explained}, saveProgress});
  const original = host.querySelector<HTMLElement>('.reader-v8-original-pane')!;
  const frame = original.querySelector<HTMLElement>('.fixture-pdf-frame')!;
  original.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  frame.getBoundingClientRect = () => new DOMRect(0, -original.scrollTop, 300, 2000);
  await act(async () => {
    original.scrollTop = 300;
    original.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(3_000);
  });
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close original page"]')!.click());
  expect(original.isConnected).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(7_000));
  expect(saveProgress.mock.calls).toEqual([
    [{sectionId: section.id, layer: 'explained', seconds: 7, finished: false}],
    [{sectionId: section.id, layer: 'original', seconds: 3, finished: false}],
  ]);
});

it('returns time to Explained when legacy Ask replaces the Original PDF pane', async () => {
  boundary.v8 = false; boundary.wide = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('fixture-pdf-frame')
      ? new DOMRect(0, -(this.closest<HTMLElement>('.reader-original-pane')?.scrollTop ?? 0), 300, 2000)
      : new DOMRect();
  });
  const saveProgress = vi.fn(async () => {});
  const explained = {...content.original, citations: [], claude: false, writtenAt: null};
  await render({book: {...book, pdf: true}, layer: 'explained', content: {...content, explained}, saveProgress});
  const original = host.querySelector<HTMLElement>('.reader-original-pane')!;
  await act(async () => {
    original.scrollTop = 300;
    original.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(3_000);
  });
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Ask the book"]')!.click());
  expect(host.querySelector('.reader-ask-aside')?.textContent).toContain('Ask Claude');
  expect(host.querySelector('.fixture-pdf-frame')).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(7_000));
  expect(saveProgress.mock.calls).toEqual([
    [{sectionId: section.id, layer: 'explained', seconds: 7, finished: false}],
    [{sectionId: section.id, layer: 'original', seconds: 3, finished: false}],
  ]);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close ask claude"]')!.click());
  expect(host.querySelector<HTMLElement>('.reader-original-pane')!.scrollTop).toBe(300);
});

it.each([0, 2000])('returns time to Explained when Original closes before its next PDF page paints (%s ms loading)', async loadingTime => {
  boundary.wide = true; boundary.loadingPdfPage = 2;
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  const saveProgress = vi.fn(async () => {});
  const explained = {...content.original, citations: [], claude: false, writtenAt: null};
  await render({book: {...book, pdf: true, pageCount: 2}, page: 1, layer: 'explained', openPdf: true,
    content: {...content, explained}, saveProgress});
  const original = host.querySelector<HTMLElement>('.reader-v8-original-pane')!;
  await act(async () => {
    original.dispatchEvent(new Event('pointerdown', {bubbles: true}));
    await vi.advanceTimersByTimeAsync(3_000);
  });
  await act(async () => button('Next page', original).click());
  expect(original.textContent).toContain('Loading page 2');
  expect(original.querySelector('.fixture-pdf-frame')).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(loadingTime));
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close original page"]')!.click());
  expect(original.isConnected).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(7_000 - loadingTime));
  expect(saveProgress.mock.calls).toEqual([
    [{sectionId: section.id, layer: 'explained', seconds: 7 - loadingTime / 1000, finished: false}],
    [{sectionId: section.id, layer: 'original', seconds: 3 + loadingTime / 1000, finished: false}],
  ]);
});

it.each(['text', 'pdf'] as const)('saves a real return in the %s pane after synchronized scrolling', async returnedPane => {
  boundary.wide = true;
  vi.useFakeTimers();
  const savePosition = vi.fn<ComponentProps<typeof ReadingView>['savePosition']>(async () => {});
  const explained = {...content.original, citations: [], claude: false, writtenAt: null};
  await render({book: {...book, pdf: true}, layer: 'explained', openPdf: true, content: {...content, explained}, savePosition});
  const text = scroller(), original = host.querySelector<HTMLElement>('.reader-v8-original-pane')!;
  for (const pane of [text, original]) {
    Object.defineProperties(pane, {scrollHeight: {value: 2000}, clientHeight: {value: 400}});
    pane.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  }
  original.querySelector<HTMLElement>('.fixture-pdf-frame')!.getBoundingClientRect = () => new DOMRect(0, -original.scrollTop, 300, 2000);
  const paragraph = text.querySelector<HTMLElement>('[data-reader-block]')!;
  paragraph.getBoundingClientRect = () => new DOMRect(0, -text.scrollTop, 300, 2000);
  paragraph.getClientRects = () => [paragraph.getBoundingClientRect()] as unknown as DOMRectList;
  const move = async (source: HTMLElement, target: HTMLElement, top: number) => {
    await act(async () => {
      source.scrollTop = top;
      source.dispatchEvent(new Event('scroll'));
      expect(target.scrollTop).toBe(top);
      // jsdom does not emit the browser's scroll event for a scrollTop assignment.
      target.dispatchEvent(new Event('scroll'));
      await vi.advanceTimersByTimeAsync(500);
    });
  };
  const [first, second] = returnedPane === 'text' ? [text, original] : [original, text];
  await move(first, second, 400);
  const firstAnchor = savePosition.mock.lastCall?.[0]?.anchor;
  expect(firstAnchor).toBeTruthy();
  await move(second, first, 800);
  expect(savePosition.mock.lastCall?.[0]?.anchor).not.toEqual(firstAnchor);
  await move(first, second, 400);
  expect(savePosition.mock.lastCall?.[0]?.anchor).toEqual(firstAnchor);
  expect(savePosition).toHaveBeenCalledTimes(3);
});

it.each([
  {fromPdf: true, takeover: false, scenario: 'a delayed Explained reflection'},
  {fromPdf: false, takeover: false, scenario: 'a delayed Original reflection'},
  {fromPdf: true, takeover: true, scenario: 'a real Explained scroll overtaking a pending reflection'},
])('keeps the active pane’s clock and position through $scenario', async ({fromPdf, takeover}) => {
  boundary.wide = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  const savePosition = vi.fn<ComponentProps<typeof ReadingView>['savePosition']>(async () => {});
  const saveProgress = vi.fn<ComponentProps<typeof ReadingView>['saveProgress']>(async () => {});
  const explained = {...content.original, citations: [], claude: false, writtenAt: null};
  await render({book: {...book, pdf: true}, layer: 'explained', openPdf: true, page: 1,
    content: {...content, explained}, savePosition, saveProgress});
  const text = scroller(), pdf = host.querySelector<HTMLElement>('.reader-v8-original-pane')!;
  for (const pane of [text, pdf]) {
    Object.defineProperties(pane, {scrollHeight: {value: pane === text ? 2544 : 2160}, clientHeight: {value: 400}});
    pane.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  }
  pdf.querySelector<HTMLElement>('.fixture-pdf-frame')!.getBoundingClientRect = () => new DOMRect(0, -pdf.scrollTop, 300, 2160);
  const block = text.querySelector<HTMLElement>('[data-reader-block]')!;
  block.getBoundingClientRect = () => new DOMRect(0, -text.scrollTop, 300, 2544);
  block.getClientRects = () => [block.getBoundingClientRect()] as unknown as DOMRectList;
  await act(async () => {
    const source = fromPdf ? pdf : text;
    source.scrollTop = fromPdf ? 440 : 536;
    source.dispatchEvent(new Event('scroll'));
    expect([pdf.scrollTop, text.scrollTop]).toEqual([440, 536]);
    if (takeover) {
      text.scrollTop = 1072;
      text.dispatchEvent(new Event('scroll'));
      expect(pdf.scrollTop).toBe(880);
    }
    // jsdom requires explicit delivery. A browser can deliver the mirrored
    // scroll several animation frames after the source moved.
    await vi.advanceTimersByTimeAsync(64);
    (fromPdf && !takeover ? text : pdf).dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(9936);
  });
  const ownsPdf = fromPdf && !takeover;
  expect.soft(saveProgress.mock.calls).toEqual([[{
    sectionId: section.id, layer: ownsPdf ? 'original' : 'explained', seconds: 10, finished: false,
  }]]);
  const saved = savePosition.mock.lastCall?.[0].anchor;
  if (ownsPdf) expect(saved).toMatchObject({page: 1, pdfOffset: 440 / 2160});
  else {
    expect(saved).toMatchObject({block: block.dataset.readerBlock, fraction: takeover ? .5 : .25});
    expect(saved?.pdfOffset).toBeUndefined();
  }
});

async function select() {
  await act(async () => {
    const range = document.createRange(); range.selectNodeContents(host.querySelector('.reader-mark-blocks p')!);
    document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
}

it('keeps the same reading surface and scroll position through the half-height Ask sheet without sending on open or suggestion', async () => {
  await render();
  const reading = scroller();
  await act(async () => {reading.scrollTop = 187; reading.dispatchEvent(new Event('scroll'));});
  await select();
  await act(async () => button('Ask', host.querySelector('.reader-v8-selection-toolbar')!).click());
  const sheet = host.querySelector('dialog[open]')!;
  expect(sheet.getAttribute('data-v8-detent')).toBe('half');
  expect(sheet.querySelector('blockquote')?.textContent).toBe('The winding number is locally constant.');
  expect(scroller()).toBe(reading); expect(reading.scrollTop).toBe(187);
  expect(host.querySelector('.reader-v8')?.getAttribute('data-chrome-collapsed')).toBe('true');
  await act(async () => button('Why is this true?', sheet).click());
  expect(sheet.querySelector('input')?.value).toBe('Why is this true?');
  expect(boundary.ask).not.toHaveBeenCalled();
  await act(async () => button('Back to reading', sheet).click());
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(scroller()).toBe(reading); expect(reading.scrollTop).toBe(187);
  expect(boundary.ask).not.toHaveBeenCalled();
});

it('offers a missing layer as a draft and sends only after the explicit Send action', async () => {
  await render({layer: 'crash'});
  await act(async () => button('Write with Claude').click());
  const sheet = host.querySelector('dialog[open]')!;
  expect(sheet.querySelector('input')?.value).toContain('Write the Crash layer');
  expect(boundary.ask).not.toHaveBeenCalled();
  await act(async () => button('Send', sheet).click());
  expect(boundary.ask).toHaveBeenCalledTimes(1);
  expect(boundary.ask.mock.calls[0][1].patch).toMatchObject({section_id: 'section', layer: 'crash'});
});

it('keeps the PDF Sheet and its tracked page position mounted while asking about a PDF selection', async () => {
  const savePosition = vi.fn(async () => {});
  await render({book: {...book, pdf: true, pageCount: 9}, page: 2, openPdf: true, savePosition});
  await act(async () => {});
  const original = host.querySelector<HTMLDialogElement>('dialog[open]')!;
  const viewport = original.querySelector<HTMLElement>('.v8-sheet-body')!;
  const frame = original.querySelector<HTMLElement>('.fixture-pdf-frame')!;
  expect(viewport.hasAttribute('data-reader-scroll')).toBe(true);
  expect(frame.dataset.readerPdfPage).toBe('2');
  vi.spyOn(viewport, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 380, 400));
  vi.spyOn(frame, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -viewport.scrollTop, 380, 1000));
  await act(async () => {
    viewport.scrollTop = 183; viewport.dispatchEvent(new Event('scroll'));
    const range = document.createRange(); range.selectNodeContents(frame.querySelector('p')!);
    document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await act(async () => button('Ask', original).click());
  const ask = [...host.querySelectorAll('dialog[open]')].find(dialog => dialog.querySelector('h2')?.textContent === 'Ask Claude')!;
  expect(ask.querySelector('blockquote')?.textContent).toBe('A compact set has a finite subcover.');
  expect(original.isConnected).toBe(true); expect(original.open).toBe(true);
  expect(original.querySelector('.v8-sheet-body')).toBe(viewport); expect(viewport.scrollTop).toBe(183);
  await act(async () => button('Back to reading', ask).click());
  expect(original.isConnected).toBe(true); expect(viewport.scrollTop).toBe(183);
  await act(async () => window.dispatchEvent(new Event('pagehide')));
  expect(savePosition).toHaveBeenLastCalledWith(expect.objectContaining({anchor: expect.objectContaining({page: 2, pdfOffset: 0.183})}));
  expect(boundary.ask).not.toHaveBeenCalled();
});

it('collapses chrome on reading down and restores it after a small upward movement or a keyboard Tab', async () => {
  await render();
  const reading = scroller();
  const chrome = host.querySelector('.reader-v8')!;
  const scroll = (top: number) => act(async () => {reading.scrollTop = top; reading.dispatchEvent(new Event('scroll'));});
  await scroll(120); expect(chrome.getAttribute('data-chrome-collapsed')).toBe('true');
  expect(host.querySelector('.reader-v8-tools')?.hasAttribute('inert')).toBe(true);
  await scroll(108); expect(chrome.getAttribute('data-chrome-collapsed')).toBe('false');
  await scroll(200); expect(chrome.getAttribute('data-chrome-collapsed')).toBe('true');
  await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab'})));
  expect(chrome.getAttribute('data-chrome-collapsed')).toBe('false');
  expect(nextChromeState({top: 200, travel: 0, collapsed: true}, 194).collapsed).toBe(true);
});

it('keeps Contents permanently available at 900px and larger and exposes all display controls', async () => {
  boundary.wide = true;
  await render();
  expect(host.querySelector('.reader-contents-pane nav[aria-label="Book contents"]')).toBeTruthy();
  await act(async () => button('Display').click());
  const display = host.querySelector('dialog[open]')!;
  expect([...display.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label')))
    .toEqual(['Font', 'Line spacing', 'Margins', 'Reading theme']);
  await act(async () => display.querySelector<HTMLButtonElement>('[aria-label="Larger text"]')!.click());
  expect(host.querySelector<HTMLElement>('.reader-v8')!.style.getPropertyValue('--reader-reading-size')).toBe('19px');
  expect(JSON.parse(localStorage.getItem(READER_DISPLAY_KEY)!)).toMatchObject({size: 19});
  expect(readReaderDisplay('{broken')).toEqual(defaultReaderDisplay);
  expect(readReaderDisplay('{"size":900,"font":"unknown","theme":"evil"}')).toMatchObject({size: 28, font: 'serif', theme: 'app'});
});

it('keeps the legacy controls and DOM when v8Look is off', async () => {
  boundary.v8 = false;
  await render();
  expect(host.querySelector('.reader-top')).toBeTruthy();
  expect(host.querySelector('.reader-askbar')).toBeTruthy();
  expect(host.querySelector('.reader-v8')).toBeNull();
  expect(host.querySelector('.reader-v8-margin-layout')).toBeNull();
  expect(host.querySelector('[role="group"][aria-label="Reading layer"]')).toBeTruthy();
  await select();
  const actions = host.querySelector('.reader-passage-actions')!;
  expect(button('Visualise', actions)).toBeTruthy();
  expect(button('Note', actions)).toBeTruthy();
  expect(button('Card', actions)).toBeTruthy();
});

it.each([false, true])('opens a native PDF Find result while retaining Find on phone or beside the text (wide=%s)', async wide => {
  boundary.wide = wide;
  const hit = {id: 'native-hit', bookId: 'book', bookTitle: 'Book', sectionId: section.id, sectionTitle: section.title,
    kind: 'page' as const, layer: 'original' as const, page: 2, quote: 'finite subcover', snippet: 'finite subcover', rank: 70};
  await render({book: {...book, pdf: true, pageCount: 3}, page: 2, openPdf: true,
    findSession: {query: 'finite subcover', scope: 'book', bookId: 'book', hitKey: 'native-hit'},
    searchFocus: {hit, query: 'finite subcover'}});
  await act(async () => {});
  const pane = wide ? host.querySelector('.reader-v8-original-pane')! : host.querySelector('dialog[open]')!;
  expect(pane.querySelector('.textLayer[data-reader-search-match]')).toBeTruthy();
  expect(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')?.value).toBe('finite subcover');
  expect(host.querySelector('.reader-section-scroll')).toBeTruthy();
  if (wide) expect(host.querySelector('dialog[open]')).toBeNull();
  else {
    expect(pane.querySelector<HTMLElement>('.v8-sheet-body')!.scrollTop).toBeGreaterThan(0);
    expect((pane as HTMLElement).scrollTop).toBe(0);
  }
});

it('opens a non-modal wide PDF and synchronizes its viewport with the reading text', async () => {
  boundary.wide = true;
  await render({book: {...book, pdf: true, pageCount: 3}, page: 2});
  await act(async () => button('Original page').click());
  const text = scroller(), original = host.querySelector<HTMLElement>('.reader-v8-original-pane')!;
  expect(original).toBeTruthy(); expect(host.querySelector('dialog[open]')).toBeNull();
  Object.defineProperties(text, {scrollHeight: {configurable: true, value: 1000}, clientHeight: {configurable: true, value: 500}});
  Object.defineProperties(original, {scrollHeight: {configurable: true, value: 2000}, clientHeight: {configurable: true, value: 500}});
  await act(async () => {text.scrollTop = 250; text.dispatchEvent(new Event('scroll'));});
  expect(original.scrollTop).toBe(750);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close original page"]')!.click());
  expect(host.querySelector('.reader-v8-original-pane')).toBeNull();
  expect(scroller()).toBe(text);
});

it.each([false, true])('keeps a transcribed PDF Find occurrence in the visible reading article (wide=%s)', async wide => {
  boundary.wide = wide;
  const hit = {id: 'transcribed', bookId: book.id, bookTitle: book.title, sectionId: section.id, sectionTitle: section.title,
    kind: 'section' as const, layer: 'original' as const, page: 2, anchor: 'paragraph', occurrence: 0,
    quote: 'compact set', snippet: 'A compact set admits a finite subcover.', rank: 85};
  const transcribed: SectionContent = {...content, original: {...content.original,
    blocks: [{type: 'paragraph', id: 'paragraph', page: 2, content: [{type: 'text', text: hit.snippet}]}]}};
  await render({book: {...book, pdf: true, pageCount: 3}, content: transcribed, page: 2, openPdf: true,
    findSession: {query: 'compact set', scope: 'book', bookId: book.id, hitKey: hit.id}, searchFocus: {hit, query: 'compact set'}});
  await act(async () => {});
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(host.querySelector('.reader-v8-original-pane')).toBeNull();
  expect(scroller().querySelector('[data-reader-search-match]')?.textContent).toContain('A compact set');
  expect(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')?.value).toBe('compact set');
});

it.each([0, 20])('lets the wide PDF drive chrome when its transcription has little scroll range (%s px)', async range => {
  boundary.wide = true;
  await render({book: {...book, pdf: true, pageCount: 3}, page: 2});
  await act(async () => button('Original page').click());
  const text = scroller(), original = host.querySelector<HTMLElement>('.reader-v8-original-pane')!;
  Object.defineProperties(text, {scrollHeight: {configurable: true, value: 640 + range}, clientHeight: {configurable: true, value: 640}});
  Object.defineProperties(original, {scrollHeight: {configurable: true, value: 1800}, clientHeight: {configurable: true, value: 600}});
  await act(async () => {
    original.scrollTop = 200; original.dispatchEvent(new Event('scroll'));
    if (range) text.dispatchEvent(new Event('scroll'));
  });
  expect(text.scrollTop).toBeCloseTo(range / 6);
  expect(host.querySelector('.reader-v8')?.getAttribute('data-chrome-collapsed')).toBe('true');
  await act(async () => {original.scrollTop = 180; original.dispatchEvent(new Event('scroll'));});
  expect(host.querySelector('.reader-v8')?.getAttribute('data-chrome-collapsed')).toBe('false');
});

it.each([false, true])('attributes a saved answer opened from Find only in the v8 reading surface (v8=%s)', async v8 => {
  boundary.v8 = v8;
  const hit = {id: 'saved-answer', bookId: book.id, bookTitle: book.title, sectionId: section.id, sectionTitle: section.title,
    kind: 'answer' as const, layer: 'original' as const, snippet: 'The count is locally constant.', rank: 70};
  await render({searchFocus: {hit, query: 'locally constant'}});
  const answer = host.querySelector('[data-reader-saved-answer]')!;
  expect(answer.textContent).toContain('The count is locally constant.');
  expect(answer.textContent?.includes('Written by Claude')).toBe(v8);
});

it('redirects legacy Ask URLs to the reading context, retaining the layer, page and anchor without sending', () => {
  expect(legacyAskTarget('book', 'section', '?layer=explained&page=3&anchor=p2', true))
    .toBe('/read/book/section?layer=explained&page=3&anchor=p2&ask=1');
  expect(legacyAskTarget('book', undefined, '', true)).toBe('/read/book?ask=1');
  expect(legacyAskTarget('book', 'section', '?layer=original', false)).toBe('/read/book/section?layer=original');
  expect(boundary.ask).not.toHaveBeenCalled();
});
