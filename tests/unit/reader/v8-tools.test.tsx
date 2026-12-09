import {act, useRef, useState, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, useLocation} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {LemmaError} from '../../../src/data/api';
import type {ReaderMark} from '../../../src/data/reader';
import {Sheet, SnackbarProvider} from '../../../src/ui/v8';
import {DocumentBuilder} from '../../../src/reader/doc/document';
import {buildMarkdown} from '../../../src/reader/doc/markdown';
import {bookReferences, indexedSectionBlocks, indexOriginal} from '../../../src/features/reader/shared/documentModel';
import {indexSections, type ReaderBook, type ReadingSection} from '../../../src/features/reader/shared/readingModel';
import {originalDocumentSearchHits} from '../../../src/features/reader/tools/originalSearch';
import {V8ReaderContents} from '../../../src/features/reader/tools/ReaderContents';
import {V8MarksPanel, useReaderMarks} from '../../../src/features/reader/tools/ReaderMarks';
import {V8ReaderFind} from '../../../src/features/reader/tools/ReaderSearch';
import {findReaderSearchMatch} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import type {ReaderFindSession, ReaderSearchHit} from '../../../src/features/reader/tools/search';

const api = vi.hoisted(() => ({
  listMarks: vi.fn(),
  command: vi.fn(),
  undo: vi.fn(),
  searchPage: vi.fn(),
  originalSearch: vi.fn(),
}));

vi.mock(import('../../../src/data/authBoundary'), async original => ({
  ...await original(),
  authOwner: () => 'owner',
  authSignedOut: () => false,
}));
vi.mock('../../../src/data/reader', () => ({reader: {listMarks: api.listMarks, command: api.command, undo: api.undo}}));
vi.mock('../../../src/features/reader/tools/readerSearchApi', () => ({
  readerSearchOwner: () => 'owner',
  readerSearchPage: api.searchPage,
  readerFindPage: api.searchPage,
  searchOriginalBooks: api.originalSearch,
}));

const sections: ReadingSection[] = [
  {id: 'preface', title: 'Preface', kind: 'preface', ord: 0, parentId: null, minutes: {}},
  {id: 'chapter', label: '1', title: 'Compact spaces', kind: 'chapter', ord: 1, parentId: null, minutes: {}},
  {id: 'covers', label: '1.1', title: 'Open covers', kind: 'section', ord: 2, parentId: 'chapter',
    minutes: {original: 4, explained: 2}},
  {id: 'finite', label: '1.1.1', title: 'Finite subcovers', kind: 'subsection', ord: 3, parentId: 'covers',
    minutes: {original: 2, explained: 1, crash: 1}},
  {id: 'chapter-2', label: '2', title: 'Continuity', kind: 'chapter', ord: 4, parentId: null, minutes: {}},
];
const book: ReaderBook = {
  id: 'book', title: 'Topology', returnTo: '/read', pdf: false, structureVersion: 1, pageCount: null, sections, position: null,
  progress: [
    {sectionId: 'covers', layer: 'original', state: 'done', seconds: 240},
    {sectionId: 'finite', layer: 'original', state: 'skipped', seconds: 0},
    {sectionId: 'finite', layer: 'explained', state: 'done', seconds: 60},
  ],
};
const saved: ReaderMark = {
  source_id: book.id, section_id: 'finite', id: 'mark-1', kind: 'highlight', layer: 'original', colour: 'green',
  anchor: {exact: 'A finite subcover', prefix: '', suffix: ' exists.'}, note: null, version: 4,
};
const note: ReaderMark = {
  ...saved, id: 'note-1', kind: 'note', colour: null, note: 'Use this in the proof.',
};
const index = indexSections(sections);
const openSection = sections[3];
let host: HTMLDivElement, root: Root, client: QueryClient;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: 30_000}}});
  vi.resetAllMocks();
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
});

async function mount(children: ReactNode) {
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>));
}

async function click(control: HTMLElement) {
  await act(async () => control.click());
}

function button(label: string) {
  const found = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(element =>
    (element.getAttribute('aria-label') ?? element.textContent?.trim()) === label);
  if (!found) throw new Error('Missing button ' + label);
  return found;
}

function updateValue(field: HTMLInputElement | HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!;
  setter.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLInputElement ? 'input' : 'change', {bubbles: true}));
}

async function settle(expectation: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
    expectation();
  });
}

it('renders the complete Contents tree with layer times, nested state and chapter progress', async () => {
  await mount(<V8ReaderContents book={book} index={index} section={openSection} layer="original"/>);
  expect(host.querySelector('a[href*="preface"]')?.textContent).toBe('Preface');
  expect(host.querySelector('[aria-current="location"]')?.textContent).toBe('1.1.1 · Finite subcovers');
  expect(host.querySelector('[aria-current] svg')?.getAttribute('aria-label')).toBe('Skipped');
  expect(host.querySelector<HTMLProgressElement>('progress[aria-label="Compact spaces progress"]')?.value).toBe(50);
  expect(host.querySelector<HTMLProgressElement>('progress[aria-label="Continuity progress"]')?.value).toBe(0);
  expect(host.querySelector('[aria-label="Contents layer"]')?.textContent).toBe('Original6 minExplained3 minCrash1 min');
  expect(host.querySelector('[aria-current]')?.closest('li')?.querySelector('dl')?.textContent).toBe('Original2 minExplained1 minCrash1 min');
  const toggle = button('1 · Compact spaces subsections');
  await click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(host.querySelector('a[href*="finite"]')).toBeNull();
  const filter = host.querySelector<HTMLInputElement>('[aria-label="Filter contents"]')!;
  await act(async () => updateValue(filter, 'finite'));
  expect(host.querySelector('a[href*="chapter?"]')?.textContent).toContain('Compact spaces');
  expect(host.querySelector('a[href*="finite"]')?.textContent).toContain('Finite subcovers');
  expect(host.querySelector('a[href*="preface"]')).toBeNull();
  await click(host.querySelector<HTMLInputElement>('input[value="explained"]')!);
  expect(host.querySelector('a[href*="finite"]')?.getAttribute('href')).toBe('/read/book/finite?layer=explained');
  expect(host.querySelector('a[href*="finite"] svg')?.getAttribute('aria-label')).toBe('Done');
  expect(host.querySelector<HTMLProgressElement>('progress[aria-label="Compact spaces progress"]')?.value).toBe(50);
});

it('finishes chapter progress after every normal reading entry while retaining supplemental references in Contents', async () => {
  const reference: ReadingSection = {...openSection, id: 'reference', parentId: openSection.id, ord: 3.5,
    kind: 'theorem', title: 'Compactness lemma', label: '1.2'};
  const completeIndex = indexSections([...sections, reference]);
  const completeBook: ReaderBook = {...book, sections: [...sections, reference],
    progress: completeIndex.contents.map(({section}) => ({sectionId: section.id, layer: 'original', state: 'done', seconds: 0}))};
  await mount(<V8ReaderContents book={completeBook} index={completeIndex} section={openSection} layer="original"/>);
  expect(host.querySelector<HTMLProgressElement>('progress[aria-label="Compact spaces progress"]')?.value).toBe(100);
  expect(host.querySelector('a[href*="reference"]')?.textContent).toContain('Compactness lemma');
});

function MarkHarness() {
  const [open, setOpen] = useState(true);
  const region = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const marks = useReaderMarks({book, ownerId: 'owner', index, section: openSection, layer: 'original', root: region,
    loadSection: async () => {throw new Error('The displayed section already has the quote.');}});
  return <SnackbarProvider><div ref={region}>
    <p data-location>{location.pathname + location.search}</p>
    <button type="button" onClick={() => setOpen(true)}>Open marks</button>
    <Sheet title="Marks" open={open} onClose={() => setOpen(false)}>
      <V8MarksPanel marks={marks} onVisit={() => setOpen(false)} onDismiss={() => setOpen(false)}/>
    </Sheet>
  </div></SnackbarProvider>;
}

it('filters four highlight colours, jumps to the quoted passage and makes a card action available', async () => {
  api.listMarks.mockResolvedValue({rows: [saved, note], nextOffset: null});
  await mount(<MarkHarness/>);
  await settle(() => expect(host.textContent).toContain('A finite subcover'));
  const colours = host.querySelector('[aria-label="Filter highlight colours"]')!;
  expect([...colours.querySelectorAll('button')].map(element => element.textContent)).toEqual(['All', 'Yellow', 'Pink', 'Green', 'Blue']);
  await click(button('Blue'));
  expect(host.textContent).toContain('No blue highlights.');
  expect(host.textContent).toContain(note.note);
  await click(button('Green'));
  const row = host.querySelector('section[aria-label="Highlights"]') ?? host.querySelector('.reader-v8-marks section')!;
  await click(row.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!);
  expect(button('Make a card')).toBeDefined();
  await act(async () => button('Delete highlight').dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, key: 'Escape'})));
  await click(row.querySelector<HTMLButtonElement>('.v8-list-main')!);
  expect(host.querySelector('[data-location]')?.textContent).toBe('/read/book/finite?layer=original&mark=mark-1');
});

it('applies a mark delete from the row menu, then waits for its journal action before undoing it', async () => {
  let rows = [saved, note];
  api.listMarks.mockImplementation(async () => ({rows, nextOffset: null}));
  let finishDelete!: () => void;
  api.command.mockImplementation(command => new Promise(resolve => {
    finishDelete = () => {
      rows = [note];
      resolve({status: 'ok', actionNo: 91, operationId: command.operationId, changed: [{id: saved.id, version: 4}]});
    };
  }));
  api.undo.mockImplementation(async actionNo => {
    rows = [saved, note];
    return {undone: actionNo, as: 92, changes: 1};
  });
  await mount(<MarkHarness/>);
  await settle(() => expect(host.textContent).toContain('Green highlight · Original'));
  await click(host.querySelector<HTMLButtonElement>('.reader-v8-marks section button[aria-haspopup="menu"]')!);
  await click(button('Delete highlight'));
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(api.command).toHaveBeenCalledWith(expect.objectContaining({
    resource: 'reader_marks', operation: 'delete', target: {source_id: book.id, id: saved.id}, expectedVersion: saved.version,
  }));
  expect(client.getQueryData<ReaderMark[]>(['reader-marks', 'owner', book.id])?.map(mark => mark.id)).toEqual([note.id]);
  await click(button('Undo'));
  expect(api.undo).not.toHaveBeenCalled();
  await act(async () => finishDelete());
  await settle(() => expect(api.undo).toHaveBeenCalledExactlyOnceWith(91));
  await click(button('Open marks'));
  expect(host.querySelector('.reader-v8-mark-quote')?.textContent).toBe(saved.anchor.exact);
});

it('rolls back an optimistic swipe delete if the Reader cannot save it', async () => {
  api.listMarks.mockResolvedValue({rows: [saved], nextOffset: null});
  api.command.mockRejectedValue(new LemmaError('offline', 'Offline'));
  await mount(<MarkHarness/>);
  await settle(() => expect(host.querySelector('.reader-v8-mark-quote')?.textContent).toBe(saved.anchor.exact));
  const gesture = host.querySelector('.v8-list-gesture[data-v8-swipe]')!;
  await act(async () => {
    for (const [type, clientX] of [['pointerdown', 152], ['pointerup', 72]] as const) {
      gesture.dispatchEvent(new PointerEvent(type, {bubbles: true, isPrimary: true, button: 0, pointerId: 2, clientX, clientY: 120}));
    }
  });
  await settle(() => expect(host.querySelector('.v8-snackbar-message')?.textContent).toContain('Could not delete the mark'));
  expect(api.command).toHaveBeenCalledOnce();
  expect(api.undo).not.toHaveBeenCalled();
  await click(button('Open marks'));
  expect(host.querySelector('.reader-v8-mark-quote')?.textContent).toBe(saved.anchor.exact);
});

const hit = (id: string, bookId = book.id, rank = 80): ReaderSearchHit => ({
  id, bookId, bookTitle: bookId === book.id ? book.title : 'Analysis', sectionId: id, sectionTitle: id,
  kind: 'section', layer: 'original', snippet: 'A finite subcover exists.', rank,
});

it('finds book and library hits, counts all fetched pages, wraps in either direction and resumes after a jump', async () => {
  const first = hit('first');
  const second = hit('second', undefined, 70);
  const fromLibrary = hit('other', 'other-book', 90);
  api.searchPage.mockImplementation(async (_owner, _query, scope, offset) => scope === null
    ? {hits: [fromLibrary, first, second], nextOffset: null}
    : offset === 0 ? {hits: [first], nextOffset: 30} : {hits: [second], nextOffset: null});
  api.originalSearch.mockResolvedValue(false);
  const visit = vi.fn<(result: ReaderSearchHit, query: string, state: ReaderFindSession) => void>();
  const close = vi.fn();
  const clearFocus = vi.fn();
  await mount(<V8ReaderFind book={book} ownerId="owner" sourceVersion={3} sectionId={openSection.id}
    onVisit={visit} onClose={close} onClearFocus={clearFocus}/>);
  const input = host.querySelector<HTMLInputElement>('[aria-label="Find text"]')!;
  const scope = host.querySelector<HTMLSelectElement>('[aria-label="Find scope"]')!;
  expect(scope.value).toBe('book');
  await act(async () => updateValue(input, 'subcover'));
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 260));});
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/2'));
  expect(api.searchPage).toHaveBeenCalledWith('owner', 'subcover', book.id, 30, expect.any(AbortSignal));
  expect(api.originalSearch).toHaveBeenCalledWith('owner', book.id, 'subcover', false, expect.any(AbortSignal), expect.any(Function), true);
  await click(button('Next match'));
  expect(visit.mock.lastCall?.[0]).toEqual(first);
  expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('1/2');
  await click(button('Previous match'));
  expect(visit.mock.lastCall?.[0]).toEqual(second);
  expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('2/2');
  await act(async () => updateValue(scope, 'library'));
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/3'));
  expect(clearFocus).toHaveBeenCalledTimes(2);
  expect(api.searchPage).toHaveBeenCalledWith('owner', 'subcover', null, 0, expect.any(AbortSignal));
  expect(api.originalSearch).toHaveBeenCalledWith('owner', book.id, 'subcover', true, expect.any(AbortSignal), expect.any(Function), true);
  await click(button('Next match'));
  expect(visit.mock.lastCall?.[0]).toEqual(fromLibrary);
  const session = visit.mock.lastCall![2];
  await mount(<V8ReaderFind key="jump" book={{...book, id: fromLibrary.bookId}} ownerId="owner" sourceVersion={9}
    sectionId={fromLibrary.sectionId} onVisit={visit} onClose={close} session={session}/>);
  expect(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')?.value).toBe('subcover');
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Find scope"]')?.value).toBe('library');
  expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('1/3');
  await click(button('Next match'));
  expect(visit.mock.lastCall?.[0]).toEqual(first);
  await click(button('Close find'));
  expect(close).toHaveBeenCalledOnce();
});

it('counts repeated words in the mounted section and steps between distinct text ranges', async () => {
  api.searchPage.mockResolvedValue({hits: [hit(openSection.id)], nextOffset: null});
  api.originalSearch.mockResolvedValue(false);
  const visit = vi.fn<(result: ReaderSearchHit, query: string, state: ReaderFindSession) => void>();
  function ReaderWithFind() {
    const readingRoot = useRef<HTMLDivElement>(null);
    return <div ref={readingRoot} data-local-reader="">
      <V8ReaderFind book={book} sectionId={openSection.id} readingRoot={readingRoot} layer="original" onVisit={visit} onClose={() => {}}/>
      <article className="reader-section" data-reader-mark-layer="original">
        <h1>Finite subcovers</h1>
        <div className="reader-mark-blocks">
          <p data-reader-anchor="definition">The first subcover is finite.</p>
          <p data-reader-anchor="example">This second subcover is finite too.</p>
        </div>
      </article>
    </div>;
  }
  await mount(<ReaderWithFind/>);
  await act(async () => updateValue(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')!, 'subcover'));
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 260));});
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/3'));
  await click(button('Next match'));
  await click(button('Next match'));
  const [current, query] = visit.mock.lastCall!;
  expect(current.occurrence).toBe(1);
  const reader = host.querySelector<HTMLElement>('[data-local-reader]')!;
  const match = findReaderSearchMatch(reader, {hit: current, query});
  expect(match?.ranges[0].startContainer.parentElement?.getAttribute('data-reader-anchor')).toBe('definition');
  expect(match?.ranges.map(range => range.toString())).toEqual(['subcover', 'subcover', 'subcover']);
  expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('2/3');
});

it('counts a printed Markdown heading once and keeps its alias and separate text occurrences navigable', async () => {
  const builder = new DocumentBuilder('markdown');
  buildMarkdown('# Compactness\n\nCompactness and compactness again.', builder);
  const doc = builder.document;
  const source = doc.sections.find(section => section.title === 'Compactness')!;
  const section = {...openSection, title: source.title, anchor: source.id};
  const imported = {...book, sections: [section]};
  const indexed = indexOriginal(doc, imported.sections);
  const blocks = indexedSectionBlocks(indexed, section)!;
  const content = {
    original: {blocks, macros: doc.macros, assets: doc.assets, figures: new Map(), unplacedFigures: []},
    references: bookReferences(imported.sections, indexed),
  };
  api.searchPage.mockResolvedValue({hits: [], nextOffset: null});
  api.originalSearch.mockImplementation(async (_owner, _book, query, _library, _signal, onHits) => {
    onHits(originalDocumentSearchHits(imported, doc, query, true));
    return false;
  });
  const visit = vi.fn<(result: ReaderSearchHit) => void>();
  await mount(<V8ReaderFind book={imported} sectionId={section.id} content={content} onVisit={visit} onClose={() => {}}/>);
  const input = host.querySelector<HTMLInputElement>('[aria-label="Find text"]')!;
  await act(async () => updateValue(input, 'Compactness'));
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/3'));
  for (let i = 0; i < 3; i++) await click(button('Next match'));
  expect(visit.mock.calls.map(([match]) => [match.anchor, match.occurrence])).toEqual([
    [blocks[0].id, 0], [blocks[1].id, 0], [blocks[1].id, 1],
  ]);

  await act(async () => updateValue(input, '#compactness'));
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/1'));
  await click(button('Next match'));
  expect(visit.mock.lastCall?.[0]).toMatchObject({kind: 'label', anchor: blocks[0].id});
});

it('counts a native PDF occurrence once when its transcription is also mounted', async () => {
  const pdfBook = {...book, pdf: true};
  const text = 'The first subcover and the second subcover.';
  const pages: ReaderSearchHit[] = [0, 1].map(occurrence => ({
    ...hit(openSection.id), id: 'pdf-find:2:' + occurrence, kind: 'page', page: 2, occurrence,
    snippet: text, quote: 'subcover',
  }));
  api.searchPage.mockResolvedValue({hits: [], nextOffset: null});
  api.originalSearch.mockImplementation(async (_owner, _book, _query, _library, _signal, onHits) => {
    onHits(pages);
    return false;
  });
  const visit = vi.fn();
  function PdfWithTranscription() {
    const readingRoot = useRef<HTMLDivElement>(null);
    return <div ref={readingRoot}>
      <V8ReaderFind book={pdfBook} sectionId={openSection.id} readingRoot={readingRoot} layer="original" onVisit={visit} onClose={() => {}}/>
      <article className="reader-section" data-reader-mark-layer="original">
        <h1>Compactness</h1>
        <div className="reader-mark-blocks" data-reader-mark-page="2"><p>{text}</p></div>
      </article>
    </div>;
  }
  await mount(<PdfWithTranscription/>);
  await act(async () => updateValue(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')!, 'subcover'));
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 260));});
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/2'));
  await click(button('Next match'));
  expect(visit.mock.lastCall?.[0]).toEqual(pages[0]);
  await click(button('Next match'));
  expect(visit.mock.lastCall?.[0]).toEqual(pages[1]);
});

it('attributes answer and generated-layer excerpts in the Find results before opening them', async () => {
  const answer: ReaderSearchHit = {...hit(openSection.id), id: 'answer', kind: 'answer', snippet: 'A generated answer.'};
  const explanation: ReaderSearchHit = {...hit(openSection.id), id: 'explanation', kind: 'layer', layer: 'explained', snippet: 'A generated explanation.'};
  api.searchPage.mockResolvedValue({hits: [answer, explanation], nextOffset: null});
  api.originalSearch.mockResolvedValue(false);
  const visit = vi.fn();
  await mount(<V8ReaderFind book={book} sectionId={openSection.id} onVisit={visit} onClose={() => {}}/>);
  await act(async () => updateValue(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')!, 'generated'));
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 260));});
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/2'));
  await click(host.querySelector<HTMLButtonElement>('.reader-v8-find-count')!);
  const rows = [...host.querySelectorAll('.reader-v8-find-results li')];
  expect(rows).toHaveLength(2);
  expect(rows.every(row => row.textContent?.includes('Written by Claude'))).toBe(true);
  await click(rows[0].querySelector('button')!);
  expect(visit.mock.lastCall?.[0]).toEqual(answer);
});

it('keeps four navigable compact matches when mounted transcription and native PDF overlap only at the heading', async () => {
  const pdfBook = {...book, pdf: true, sections: book.sections.map(section => ({...section, pageFrom: 2, pageTo: 3}))};
  const native: ReaderSearchHit[] = [
    {...hit(openSection.id), id: 'pdf:2:0', kind: 'page', page: 2, occurrence: 0, quote: 'Compact',
      snippet: 'Compactness\nA com-\npact set admits a finite subcover of every open cover.'},
    ...[0, 1].map(occurrence => ({...hit(openSection.id), id: 'pdf:3:' + occurrence, kind: 'page' as const, page: 3,
      occurrence, quote: 'compact', snippet: 'Continuity\nA continuous image of a compact space is compact.'})),
  ];
  api.searchPage.mockResolvedValue({hits: [], nextOffset: null});
  api.originalSearch.mockImplementation(async (_owner, _book, _query, _library, _signal, onHits) => {onHits(native); return false;});
  const visit = vi.fn();
  function Topology() {
    const readingRoot = useRef<HTMLDivElement>(null);
    return <div ref={readingRoot} data-topology="">
      <V8ReaderFind book={pdfBook} sectionId={openSection.id} readingRoot={readingRoot} layer="original" onVisit={visit} onClose={() => {}}/>
      <article className="reader-section" data-reader-mark-layer="original">
        <h1>Compactness</h1><div className="reader-mark-blocks"><p data-reader-anchor="body" data-reader-mark-page="2">A compact set admits a finite subcover.</p></div>
      </article>
    </div>;
  }
  await mount(<Topology/>);
  await act(async () => updateValue(host.querySelector<HTMLInputElement>('[aria-label="Find text"]')!, 'compact'));
  await act(async () => {await new Promise(resolve => setTimeout(resolve, 260));});
  await settle(() => expect(host.querySelector('.reader-v8-find-count')?.textContent).toBe('0/4'));
  await click(button('Next match'));
  const text = visit.mock.lastCall![0] as ReaderSearchHit;
  expect(text.kind).toBe('section');
  const match = findReaderSearchMatch(host.querySelector('[data-topology]')!, {hit: text, query: 'compact'});
  expect(match?.ranges[0].startContainer.parentElement?.dataset.readerAnchor).toBe('body');
  for (const hit of native) {
    await click(button('Next match'));
    expect(visit.mock.lastCall![0]).toEqual(hit);
  }
});
