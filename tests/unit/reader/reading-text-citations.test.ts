import {act, createElement} from 'react';
import {readFileSync} from 'node:fs';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {createMemoryRouter, MemoryRouter, RouterProvider} from 'react-router';
import {expect, it, vi} from 'vitest';
import type {ReaderSection as StoredSection} from '../../../src/data/reader';
import {parseReaderDocument, type ReaderSection} from '../../../src/reader/doc';
import {MAX_PAGE_CHARS, splitTextSource, type TextKind} from '../../../src/pdf/text-source';
import {ReadingBlocks} from '../../../src/features/reader/read/ReadingBlocks';
import {textParts} from '../../../src/features/reader/shared/readingContent';
import {documentBlocks} from '../../../src/features/reader/shared/documentModel';
import {indexSections, resolveReadingVisit, sectionPath} from '../../../src/features/reader/shared/readingModel';
import {scrollToReadingTarget} from '../../../src/features/reader/shared/readingPosition';
import {OriginalCitations} from '../../../src/features/reader/tools/ReaderReferenceLink';
import {useReaderPeek} from '../../../src/features/reader/tools/ReaderReferencePeek';
import {prepareResearchReport} from '../../../supabase/functions/mcp/research-report';

const fixture = vi.hoisted(() => ({
  filename: '', source: {} as ReturnType<typeof splitTextSource>, sections: [] as StoredSection[],
}));
vi.mock('../../../src/data', () => ({getApi: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({
  authGeneration: () => 2, authOwner: () => 'owner', authSignedOut: () => false, onAccountChange: () => {},
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/reader', () => ({reader: {
  readBook: async (id: string) => ({source_id: id, title: 'Text book', page_count: fixture.source.pageCount, structure_version: 1}),
  listSections: async () => ({rows: fixture.sections, nextOffset: null}),
  readPosition: async () => null, listProgress: async () => ({rows: [], nextOffset: null}),
  readSection: async (_book: string, section: string) => ({
    body: fixture.sections.find(row => row.id === section)?.body || 'Fallback should not replace the typed document',
  }),
  listFigures: async () => ({rows: [], nextOffset: null}),
  listLayers: async () => ({rows: [{id: 'layer', layer: 'explained', body: 'An explanation.', author: 'owner',
    refs: fixture.source.pages.map(({page}) => ({kind: 'page', page})), cleared: false}], nextOffset: null}),
}}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  expect(['sources', 'source_pages']).toContain(table);
  const filters = new Map<string, string>();
  const query = {
    select: () => query, order: () => query, eq: (key: string, value: string) => {filters.set(key, value); return query;},
    maybeSingle: async () => ({data: {filename: fixture.filename, storage_path: null,
      outline: fixture.source.outline, has_text: true, projects: null}, error: null}),
    range: async (start: number, end: number) => {
      expect(filters.get('user_id')).toBe('owner');
      return {data: fixture.source.pages.slice(start, end + 1), error: null};
    },
  };
  return query;
}})}));

type NativeIndex = Pick<ReturnType<typeof splitTextSource>, 'outline' | 'pages'>;

async function openSource(id: string, text: string, kind: TextKind = 'md', nativeIndex?: NativeIndex) {
  fixture.filename = 'source.' + kind;
  fixture.source = splitTextSource(text, kind);
  if (nativeIndex) fixture.source = {...fixture.source, ...nativeIndex, pageCount: nativeIndex.pages.length};
  const document = await parseReaderDocument(new File([text], fixture.filename));
  fixture.sections = [];
  const walk = (sections: ReaderSection[], parent: string | null) => {
    for (const section of sections) {
      const rowId = 'stored-' + section.id;
      fixture.sections.push({id: rowId, source_id: id, parent_id: parent, ord: fixture.sections.length, title: section.title,
        kind: section.kind, anchor: section.label ?? section.id, label: section.number ?? null, page_from: null, page_to: null,
        body: '', words: section.words, minutes: section.minutes, structure_version: 1, active: true});
      walk(section.children, rowId);
    }
  };
  walk(document.sections, null);
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const book = (await liveReader.book(id))!;
  if (nativeIndex) book.nativeOriginal = document;
  const layer = (await liveReader.section(book, book.sections[0])).explained!;
  return {book, layer, liveReader};
}

it('opens Original in the second Markdown chapter for its virtual page citation', async () => {
  const {book, layer, liveReader} = await openSource('two-chapters', '# First\n\nFirst chapter.\n\n# Second\n\nSecond chapter.');
  expect(book.sections.every(section => !section.pageFrom && !section.pageTo)).toBe(true);
  const citation = layer.citations.find(citation => citation.label === 'p. 2')!;
  const second = book.sections.find(section => section.title === 'Second')!;
  const original = (await liveReader.section(book, second)).original;
  expect(citation).toEqual({sectionId: second.id, anchor: original.blocks[0].id, label: 'p. 2'});
  const url = new URL(sectionPath(book.id, citation, 'original'), 'https://example.invalid');
  const saved = {sectionId: second.id, layer: 'original' as const,
    anchor: {block: 'old', fraction: .8, offset: 0}, updatedAt: 1000};
  expect(resolveReadingVisit(indexSections(book.sections), saved, second.id, url.searchParams))
    .toMatchObject({section: second, layer: 'original', anchor: citation.anchor, page: undefined, restore: null});
});

it('keeps untitled leads, continuation paragraphs and repeated headings on their own text pages', async () => {
  const paragraphs = Array.from({length: 30}, (_, index) => 'Paragraph ' + index + '. ' + 'Continue reading this explanation. '.repeat(15));
  const {book, layer, liveReader} = await openSource('continuations',
    'An untitled preface.\n\n# Repeated\n\nThe first chapter.\n\n# Repeated\n\n' + paragraphs.join('\n\n'));
  expect(fixture.source.pageCount).toBeGreaterThan(3);
  const starts = new Set(fixture.source.outline.map(item => item.page));
  const continuation = fixture.source.pages.find(page => page.page > 3 && !starts.has(page.page))!;
  const expected = continuation.body.split('\n\n')[0].trim();
  const citation = layer.citations.find(citation => citation.label === 'p. ' + continuation.page)!;
  const second = book.sections.filter(section => section.title === 'Repeated')[1];
  expect(citation.sectionId).toBe(second.id);
  const original = (await liveReader.section(book, second)).original;
  expect([...textParts(original.blocks)].find(part => part.block.id === citation.anchor)?.text.trim()).toBe(expected);
  const lead = layer.citations.find(citation => citation.label === 'p. 1')!;
  expect(lead.sectionId).toBe(book.sections[0].id);
  const leadOriginal = (await liveReader.section(book, book.sections[0])).original;
  expect([...textParts(leadOriginal.blocks)].find(part => part.block.id === lead.anchor)?.text).toBe('An untitled preface.');
});

it('maps a LaTeX continuation inside a subsection to that subsection’s full-document block', async () => {
  const paragraphs = Array.from({length: 30}, (_, index) => 'Example ' + index + '. ' + 'A continuous curve has a winding number. '.repeat(14));
  const {book, layer, liveReader} = await openSource('latex-continuation',
    '\\chapter{First}\nAn introduction.\n\\section{Second}\nSection opening.\n\\subsection{Inside}\n' + paragraphs.join('\n\n'), 'tex');
  const continuation = fixture.source.pages.find(page => page.page > 2)!;
  const citation = layer.citations.find(citation => citation.label === 'p. ' + continuation.page)!;
  const inside = book.sections.find(section => section.title === 'Inside')!;
  expect(citation.sectionId).toBe(inside.id);
  const original = (await liveReader.section(book, inside)).original;
  expect([...textParts(original.blocks)].find(part => part.block.id === citation.anchor)?.text.trim())
    .toBe(continuation.body.split('\n\n')[0].trim());
});

it('opens the cited passage of a native LaTeX section with several Library pages', async () => {
  const title = 'One long section';
  const paragraphs = Array.from({length: 24}, (_, index) => 'Passage ' + (index + 1) + '. ' +
    'A complex number is a point in a plane. '.repeat(19).trim());
  const pages = [0, 10, 20].map((start, index) => ({page: index + 1, label: String(index + 1),
    body: (start ? '' : '## ' + title + '\n\n') + paragraphs.slice(start, start + 10).join('\n\n')}));
  const {book, layer, liveReader} = await openSource('native-pages', '\\section{' + title + '}\n\n' + paragraphs.join('\n\n'),
    'tex', {pages, outline: [{title, page: 1, level: 0}]});
  const parts = [...textParts((await liveReader.section(book, book.sections[0])).original.blocks)];
  expect(layer.citations.map(citation => parts.find(part => part.block.id === citation.anchor)?.text))
    .toEqual([title, paragraphs[10], paragraphs[20]]);
});

it('matches styled headings when a native upload retains its legacy raw TeX pages', async () => {
  const text = '\\section{A \\emph{styled} heading}\n\nFirst passage.\n\n\\section{Next}\n\nSecond passage.';
  const {book, layer} = await openSource('native-legacy-tex', text, 'tex', splitTextSource(text, 'tex'));
  expect(layer.citations.map(citation => [citation.label, citation.sectionId])).toEqual(
    book.sections.map((section, index) => ['p. ' + (index + 1), section.id]));
});

const image = '![](https://example.invalid/diagram.png)';

it.each([
  {name: 'image-only source', text: image, firstPage: true},
  {name: 'image-led continuation', text: '# Diagrams\n\n' + 'x'.repeat(5994) + '\n\n' + image +
    '\n\n' + 'The diagram shows a cycle. '.repeat(100), firstPage: false},
])('cites and focuses the Original figure for an $name', async ({name, text, firstPage}) => {
  const {book, layer, liveReader} = await openSource(name, text);
  const page = fixture.source.pages.find(page => page.body.startsWith(image));
  expect(page).toBeDefined();
  expect(page?.page === 1).toBe(firstPage);
  const current = book.sections[0];
  const content = await liveReader.section(book, current);
  const {original, references} = content;
  const figure = original.blocks.find(block => block.type === 'figure');
  expect(figure).toBeDefined();
  const citation = layer.citations.find(citation => citation.label === 'p. ' + page?.page);
  expect(citation).toEqual({sectionId: current.id, anchor: figure?.id, label: 'p. ' + page?.page});
  const url = new URL(sectionPath(book.id, citation!, 'original'), 'https://example.invalid');
  const visit = resolveReadingVisit(indexSections(book.sections), null, current.id, url.searchParams);
  expect(visit.layer).toBe('original');

  function CitationVisit() {
    const {open, peek} = useReaderPeek({book, section: current, content, loadSection: async () => content});
    return createElement('div', {'data-reference-peek': peek?.status},
      createElement(OriginalCitations, {book: book.id, written: layer, onReference: open}));
  }
  const router = createMemoryRouter([{path: '/read/:book/:section', element: createElement(CitationVisit)}], {
    initialEntries: [sectionPath(book.id, {sectionId: current.id}, 'explained')],
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(createElement(RouterProvider, {router})));
    const link = [...host.querySelectorAll('a')].find(item => item.textContent === citation?.label);
    expect(link).toBeDefined();
    await act(async () => link!.click());
    expect(router.state.location).toMatchObject({pathname: url.pathname, search: url.search});
    expect(host.querySelector('[data-reference-peek]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    router.dispose();
    host.remove();
    vi.unstubAllGlobals();
  }

  const scroller = document.createElement('div');
  scroller.innerHTML = renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(ReadingBlocks, {book: book.id, content: original, references})));
  document.body.append(scroller);
  try {
    expect(scrollToReadingTarget(scroller, visit.anchor!)).toBe(true);
    expect(document.activeElement?.getAttribute('data-reader-anchor')).toBe(figure?.id);
    expect(document.activeElement?.querySelector('figure img')?.getAttribute('src')).toBe('https://example.invalid/diagram.png');
  } finally {
    scroller.remove();
  }
});

it.each([
  {name: 'hard-cut quoted text', code: Array.from({length: 260}, (_, index) =>
    `const sample${String(index).padStart(3, '0')} = "A value preserved across a hard cut.";`).join('\n'), length: MAX_PAGE_CHARS},
  {name: 'hard cut at a surrogate pair', code: 'x'.repeat(MAX_PAGE_CHARS - '```js\n'.length - 1) +
    '🧭' + 'z'.repeat(200), length: MAX_PAGE_CHARS - 1},
])('restores $name without changing the code or the following sections', async ({name, code, length}) => {
  const source = '# Example\n\n```js\n' + code + '\n```\n\nAn ordinary paragraph.\n\n# Next\n\nA different section.';
  const {book, liveReader} = await openSource(name, source);
  const firstCodePage = fixture.source.pages.find(page => page.body.startsWith('```js'));
  expect(firstCodePage?.body.length).toBe(length);
  const example = book.sections.find(section => section.title === 'Example')!;
  const {original} = await liveReader.section(book, example);
  expect(original.blocks.map(block => block.type)).toEqual(['heading', 'code', 'paragraph']);
  expect(original.blocks[1]).toMatchObject({type: 'code', text: code});
  expect(original.blocks[2]).toMatchObject({content: [{type: 'text', text: 'An ordinary paragraph.'}]});
  const next = book.sections.find(section => section.title === 'Next')!;
  expect((await liveReader.section(book, next)).original.blocks[1])
    .toMatchObject({content: [{type: 'text', text: 'A different section.'}]});
});

it('keeps bundled paragraphs after a full-length paragraph on their own blocks', async () => {
  const full = 'a'.repeat(MAX_PAGE_CHARS);
  const {book, liveReader} = await openSource('full paragraph', full + '\n\nFirst paragraph.\n\nSecond paragraph.');
  expect(fixture.source.pages.map(page => page.body)).toEqual([full, 'First paragraph.\n\nSecond paragraph.']);
  const {original} = await liveReader.section(book, book.sections[0]);
  expect([...textParts(original.blocks)].map(part => part.text)).toEqual([full, 'First paragraph.', 'Second paragraph.']);
});

it('demonstrates why a discarded legacy LaTeX preamble needs the original source to recover its macros', async () => {
  const text = readFileSync('tests/fixtures/reader/reading-view.tex', 'utf8');
  const alternative = text.replace('\\newcommand{\\C}{\\mathbb{C}}', '\\newcommand{\\C}{\\mathbb{R}}');
  expect(alternative).not.toBe(text);
  expect(new TextEncoder().encode(alternative).length).toBe(new TextEncoder().encode(text).length);
  expect(splitTextSource(text, 'tex')).toEqual(splitTextSource(alternative, 'tex'));
  const originalDocument = await parseReaderDocument(new File([text], 'reading-view.tex'));
  const alternativeDocument = await parseReaderDocument(new File([alternative], 'reading-view.tex'));
  expect(originalDocument.macros['\\C']).toBe('\\mathbb{C}');
  expect(alternativeDocument.macros['\\C']).toBe('\\mathbb{R}');
  const {book, liveReader} = await openSource('legacy-preamble-evidence', text, 'tex');
  const winding = book.sections.find(section => section.title === 'The winding number')!;
  const {original} = await liveReader.section(book, winding);
  expect(original.macros).not.toHaveProperty('\\C');
  // This is evidence for BUG2100's Needs a decision exception, not a guessed
  // definition: the same persisted input represents two different meanings.
  book.nativeOriginal = originalDocument;
  book.source.version = (book.source.version ?? 0) + 1;
  expect((await liveReader.section(book, winding)).original.macros['\\C']).toBe('\\mathbb{C}');
});

it('demonstrates the indistinguishable legacy full-paragraph and hard-cut page boundary', async () => {
  const full = 'a'.repeat(MAX_PAGE_CHARS), tail = 'The second paragraph.';
  const separate = full + '\n\n' + tail, continuous = full + tail;
  const continuousSource = '\n\n' + continuous;
  expect(new TextEncoder().encode(separate).length).toBe(new TextEncoder().encode(continuousSource).length);
  expect(splitTextSource(separate, 'md')).toEqual(splitTextSource(continuousSource, 'md'));
  const document = await parseReaderDocument(new File([separate], 'source.md'));
  expect([...textParts(documentBlocks(document))].map(part => part.text)).toEqual([full, tail]);
  const {book, liveReader} = await openSource('legacy-boundary-evidence', separate);
  const {original} = await liveReader.section(book, book.sections[0]);
  expect([...textParts(original.blocks)].map(part => part.text)).toEqual([continuous]);
  // Restoring the actual source distinguishes the paragraphs; altering the
  // legacy length heuristic alone would corrupt the valid hard-cut case.
  book.nativeOriginal = document;
  book.source.version = (book.source.version ?? 0) + 1;
  expect([...textParts((await liveReader.section(book, book.sections[0])).original.blocks)].map(part => part.text))
    .toEqual([full, tail]);
});

it('opens a saved research report from Reader sections and renders its exact quote citation', async () => {
  const runId = '11111111-1111-4111-8111-111111111111';
  const bookId = '22222222-2222-4222-8222-222222222222';
  const sourceId = '33333333-3333-4333-8333-333333333333';
  const sourceUrl = 'https://example.org/report';
  const quote = 'Observed recovery follows the sampling threshold.';
  const report = await prepareResearchReport({run_id: runId, question: 'How is the signal recovered?', sources: [{
    id: sourceId, status: 'read', url: sourceUrl, title: 'Sampling study', excerpt: quote, fetched_at: '2026-12-08T00:00:00Z',
  }]}, {summary: 'Signal recovery depends on sampling.', findings: [{text: 'Recovery has a sampling threshold.',
    citations: [{source_id: sourceId, quote}]}], disagreements: [], unverified: []});
  fixture.filename = `research-report-${runId}.md`;
  fixture.source = {...splitTextSource('', 'md'), pageCount: 0, pages: [], outline: []};
  fixture.sections = report.sections.map(section => ({...section, source_id: bookId, label: null,
    page_from: null, page_to: null, active: true, structure_version: 1}));

  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const book = (await liveReader.book(bookId))!;
  expect(book.source.storage_path).toBeNull();
  expect(resolveReadingVisit(indexSections(book.sections), null, undefined, new URLSearchParams()).section?.title).toBe('Summary');
  const findings = book.sections.find(section => section.title === 'Findings')!;
  const {original, references} = await liveReader.section(book, findings);
  expect(original.blocks.map(block => block.type)).toEqual(['list']);

  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(ReadingBlocks, {book: book.id, content: original, references})));
  expect(view.querySelector('li')?.textContent).toBe('Recovery has a sampling threshold. [1]');
  const link = view.querySelector('a');
  expect(link?.textContent).toBe('[1]');
  expect(link?.getAttribute('href')).toBe(`${sourceUrl}#:~:text=${encodeURIComponent(quote)}`);
});
