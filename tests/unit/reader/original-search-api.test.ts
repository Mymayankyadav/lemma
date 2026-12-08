import {beforeEach, expect, it, vi} from 'vitest';
import {DocumentBuilder} from '../../../src/reader/doc/document';
import {buildLatex} from '../../../src/reader/doc/latex';
import {buildMarkdown} from '../../../src/reader/doc/markdown';
import {bookReferences, indexedSectionBlocks, indexOriginal} from '../../../src/features/reader/shared/documentModel';
import type {LiveReadingBook} from '../../../src/features/reader/shared/liveReader';
import {expandReaderFindHits, searchOriginalBooks} from '../../../src/features/reader/tools/readerSearchApi';
import {findReaderSearchMatch} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import type {ReaderSearchHit} from '../../../src/features/reader/tools/search';

const reads = vi.hoisted(() => ({book: vi.fn(), section: vi.fn(), signed: vi.fn(), parse: vi.fn(), list: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({authOwner: () => 'owner', authGeneration: () => 1, authSignedOut: () => false}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null, deviceSessionId: () => null}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://example.invalid', supabasePublishableKey: 'fixture'}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({auth: {getSession: async () => ({
  data: {session: {user: {id: 'owner'}, access_token: 'fixture'}}, error: null,
})}})}));
vi.mock('@supabase/supabase-js', () => ({createClient: () => ({storage: {from: () => ({createSignedUrl: reads.signed})}})}));
vi.mock('../../../src/data/reader', () => ({reader: {listBooks: reads.list}}));
vi.mock('../../../src/reader/doc', () => ({parseReaderDocument: reads.parse}));
vi.mock('../../../src/features/reader/shared/liveReader', () => ({liveReader: {book: reads.book, section: reads.section}}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({default: 'worker'}));

beforeEach(() => {
  for (const mock of Object.values(reads)) mock.mockReset();
  reads.list.mockResolvedValue({rows: [], nextOffset: null});
});

it.each([false, true])('expands repeated phrases in unopened generated sections before book/library navigation (library=%s)', async library => {
  const book: LiveReadingBook = {ownerId: 'owner', id: 'book', title: 'Book', returnTo: '/', pdf: false,
    pageCount: 1, structureVersion: 1, position: null, progress: [],
    source: {filename: 'book.md', storage_path: null, has_text: true, outline: [], projects: null, version: 1},
    sections: [{id: 'first', parentId: null, ord: 0, kind: 'section', title: 'First', minutes: {}},
      {id: 'unopened', parentId: null, ord: 1, kind: 'section', title: 'Unopened', minutes: {}}]};
  const text = 'A finite subcover exists. A finite subcover suffices.';
  const blocks = [{type: 'paragraph', id: 'explanation', content: [{type: 'text', text}]}];
  reads.book.mockImplementation(async id => ({...book, id}));
  reads.section.mockResolvedValue({original: {blocks: []}, explained: {blocks}});
  const row: ReaderSearchHit = {id: 'one-index-row', bookId: 'book', bookTitle: 'Book', sectionId: 'unopened', sectionTitle: 'Unopened',
    layer: 'explained', kind: 'layer', snippet: text, rank: 70};
  const rows = library ? [row, {...row, bookId: 'second-book'}] : [row];
  const result = await expandReaderFindHits('owner', 'finite subcover', rows, new AbortController().signal);
  expect(result.partial).toBe(false);
  expect(result.hits).toHaveLength(library ? 4 : 2);
  expect(result.hits.slice(0, 2).map(hit => [hit.anchor, hit.occurrence])).toEqual([['explanation', 0], ['explanation', 1]]);
  expect(reads.section.mock.calls.every(([, section]) => section.id === 'unopened')).toBe(true);
  const host = document.createElement('div');
  host.innerHTML = '<article class="reader-section"><div data-reader-mark-layer="explained"><p data-reader-anchor="explanation"></p></div></article>';
  host.querySelector('p')!.textContent = text;
  const first = findReaderSearchMatch(host, {hit: result.hits[0], query: 'finite subcover'})!;
  const second = findReaderSearchMatch(host, {hit: result.hits[1], query: 'finite subcover'})!;
  expect(first.ranges[0].startOffset).toBe(text.indexOf('finite subcover'));
  expect(second.ranges[0].startOffset).toBe(text.lastIndexOf('finite subcover'));
});

it.each([
  {query: 'bound continuity', text: 'The bound holds and continuity follows.', quote: 'bound holds and continuity'},
  {query: 'hilbert-space', text: 'Read [the theorem](https://example.invalid/hilbert-space).', quote: 'hilbert-space'},
])('keeps indexed context or hidden Markdown reviewable when literal expansion is empty: $query', async ({query, text, quote}) => {
  const builder = new DocumentBuilder('markdown');
  buildMarkdown('# Explanation\n\n' + text, builder);
  const book: LiveReadingBook = {ownerId: 'owner', id: 'book', title: 'Book', returnTo: '/', pdf: false,
    pageCount: 1, structureVersion: 1, position: null, progress: [],
    source: {filename: 'book.md', storage_path: null, has_text: true, outline: [], projects: null, version: 1},
    sections: [{id: 'unopened', parentId: null, ord: 0, kind: 'section', title: 'Unopened', minutes: {}}]};
  reads.book.mockResolvedValue(book);
  reads.section.mockResolvedValue({explained: {blocks: builder.document.sections.flatMap(section => section.blocks)}});
  const row: ReaderSearchHit = {id: 'indexed-context', bookId: book.id, bookTitle: book.title, sectionId: 'unopened',
    sectionTitle: 'Unopened', layer: 'explained', kind: 'layer', snippet: text, quote, rank: 70};
  const result = await expandReaderFindHits('owner', query, [row], new AbortController().signal);
  expect(result).toEqual({hits: [row], partial: false});
  const pages: ReaderSearchHit[] = [1, 2].map(page => ({...row, id: 'page-' + page, kind: 'page', page}));
  expect((await expandReaderFindHits('owner', query, pages, new AbortController().signal)).hits).toEqual(pages);
  const host = document.createElement('div');
  host.innerHTML = '<article class="reader-section"><div data-reader-mark-layer="explained"><p data-reader-anchor="body"></p></div></article>';
  host.querySelector('p')!.textContent = query === 'bound continuity' ? text : 'Read the theorem.';
  if (query === 'hilbert-space') {
    const excerpt = document.createElement('div');
    excerpt.dataset.readerSearchExcerpt = '';
    excerpt.textContent = text;
    host.append(excerpt);
  }
  const match = findReaderSearchMatch(host, {hit: result.hits[0], query});
  expect(match).toBeDefined();
  if (query === 'bound continuity') expect(match!.ranges[0].toString()).toBe(quote);
  else expect(match!.element.dataset.readerSearchExcerpt).toBe('');
});

it('searches the extracted native document without reparsing its PDF storage carrier', async () => {
  const builder = new DocumentBuilder('latex');
  buildLatex(builder, String.raw`\begin{document}\section{Attached chapter}The recovered native phrase is available.\end{document}`, 'main.tex');
  const source = builder.document.sections.find(section => section.title === 'Attached chapter')!;
  const book: LiveReadingBook = {ownerId: 'owner', id: 'book', title: 'Book', returnTo: '/', pdf: false,
    pageCount: 1, structureVersion: 1, position: null, progress: [], nativeOriginal: builder.document,
    source: {filename: 'original.zip', storage_path: 'owner/book.pdf', has_text: true, outline: [], projects: null, version: 2},
    sections: [{id: 'section', parentId: null, ord: 0, kind: 'section', title: source.title, anchor: source.id, minutes: {}}]};
  reads.book.mockResolvedValue(book);
  const hits: ReaderSearchHit[] = [];
  expect(await searchOriginalBooks('owner', book.id, 'recovered native phrase', false,
    new AbortController().signal, batch => hits.push(...batch))).toBe(false);
  expect(hits.some(hit => hit.sectionId === 'section' && hit.quote === 'recovered native phrase' && !!hit.anchor)).toBe(true);
  expect(reads.signed).not.toHaveBeenCalled();
  expect(reads.parse).not.toHaveBeenCalled();
});

it('keeps cross-section label jumps in library search for text imports without a stored file', async () => {
  const book: LiveReadingBook = {ownerId: 'owner', id: 'book', title: 'Book', returnTo: '/', pdf: false,
    pageCount: 1, structureVersion: 1, position: null, progress: [],
    source: {filename: 'book.tex', storage_path: null, has_text: true, outline: [], projects: null, version: 1},
    sections: [{id: 'first', parentId: null, ord: 0, kind: 'section', title: 'First', minutes: {}},
      {id: 'remote', parentId: null, ord: 1, kind: 'section', title: 'Remote', minutes: {}}]};
  reads.book.mockResolvedValue(book);
  reads.section.mockResolvedValue({references: {names: new Map([['thm:remote', {sectionId: 'remote', anchor: 'theorem-block'}]]),
    sections: new Map()}, original: {blocks: [], macros: {}, assets: {}, figures: new Map(), unplacedFigures: []}});
  const hits: ReaderSearchHit[] = [];
  expect(await searchOriginalBooks('owner', book.id, 'thm:remote', true,
    new AbortController().signal, batch => hits.push(...batch))).toBe(false);
  expect(hits.map(hit => [hit.kind, hit.sectionId, hit.anchor])).toContainEqual(['label', 'remote', 'theorem-block']);
  expect(reads.signed).not.toHaveBeenCalled();
  expect(reads.list).toHaveBeenCalledTimes(1);
});

it.each([false, true])('finds a printed equation heading in a later no-file section through its alias (library=%s)', async library => {
  const builder = new DocumentBuilder('markdown');
  buildMarkdown('# Introduction\n\nWarm-up text.\n\n## Equation 4.12: Identity\n\n$$x+y=z$$', builder);
  const source = builder.document.sections.flatMap(section => [section, ...section.children]);
  const remote = source.find(section => section.title.includes('Equation 4.12'))!;
  const book: LiveReadingBook = {ownerId: 'owner', id: 'book', title: 'Book', returnTo: '/', pdf: false,
    pageCount: 1, structureVersion: 1, position: null, progress: [],
    source: {filename: 'book.md', storage_path: null, has_text: true, outline: [], projects: null, version: 1},
    sections: source.map((section, ord) => ({id: 'stored-' + ord, parentId: ord ? 'stored-0' : null, ord,
      kind: section.kind, title: section.title, anchor: section.id, minutes: {}}))};
  const indexed = indexOriginal(builder.document, book.sections);
  const references = bookReferences(book.sections, indexed);
  reads.book.mockResolvedValue(book);
  reads.section.mockImplementation(async (_book, section) => ({references, original: {
    blocks: indexedSectionBlocks(indexed, section), macros: {}, assets: {}, figures: new Map(), unplacedFigures: [],
  }}));
  const hits: ReaderSearchHit[] = [];
  expect(await searchOriginalBooks('owner', book.id, 'Eq. (4.12)', library,
    new AbortController().signal, batch => hits.push(...batch))).toBe(false);
  const target = book.sections.find(section => section.anchor === remote.id)!;
  expect(hits.some(hit => hit.kind === 'label' && hit.sectionId === target.id && hit.anchor === remote.blocks[0].id)).toBe(true);
  expect(reads.section).toHaveBeenCalledWith(book, target);
  expect(reads.signed).not.toHaveBeenCalled();
});
