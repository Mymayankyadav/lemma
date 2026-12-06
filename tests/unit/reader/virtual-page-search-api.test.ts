import {beforeEach, expect, it, vi} from 'vitest';
import type {ReaderSection as StoredSection} from '../../../src/data/reader';
import {MAX_PAGE_CHARS, splitTextSource, type TextKind} from '../../../src/pdf/text-source';
import {parseReaderDocument, type ReaderSection} from '../../../src/reader/doc';
import {liveReader} from '../../../src/features/reader/shared/liveReader';
import {sectionPath} from '../../../src/features/reader/shared/readingModel';
import {readerSearchPage} from '../../../src/features/reader/tools/readerSearchApi';
import {groupSearchHits, SEARCH_PAGE_SIZE} from '../../../src/features/reader/tools/search';

type BookFixture = {filename: string; storagePath: string | null; source: ReturnType<typeof splitTextSource>; sections: StoredSection[]};
const fixture = vi.hoisted(() => ({books: new Map<string, BookFixture>(), rpc: vi.fn(), readSection: vi.fn()}));
vi.mock('../../../src/data', () => ({getApi: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({
  authOwner: () => 'owner', authGeneration: () => 1, authSignedOut: () => false, onAccountChange: () => {},
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null, deviceSessionId: () => null}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://example.invalid', supabasePublishableKey: 'fixture'}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: sourceQuery, auth: {getSession: async () => ({
  data: {session: {user: {id: 'owner'}, access_token: 'fixture'}}, error: null,
})}})}));
vi.mock('@supabase/supabase-js', () => ({createClient: () => ({rpc: fixture.rpc, from: sourceQuery})}));
vi.mock('../../../src/data/reader', () => ({reader: {
  readBook: async (id: string) => ({source_id: id, title: 'Book', page_count: fixture.books.get(id)!.source.pageCount, structure_version: 1}),
  listSections: async (id: string) => ({rows: fixture.books.get(id)!.sections, nextOffset: null}),
  readPosition: async () => null, listProgress: async () => ({rows: [], nextOffset: null}),
  readSection: fixture.readSection, listFigures: async () => ({rows: [], nextOffset: null}),
  listLayers: async () => ({rows: [], nextOffset: null}),
}}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({default: 'worker'}));

function sourceQuery(table: string) {
  const filters = new Map<string, string>();
  let pages: number[] = [];
  const pageRows = () => {
    expect(table).toBe('source_pages');
    expect(filters.get('user_id')).toBe('owner');
    return fixture.books.get(filters.get('source_id')!)!.source.pages;
  };
  const query = {
    select: () => query, order: () => query, eq: (key: string, value: string) => {filters.set(key, value); return query;},
    in: (key: string, values: number[]) => {expect(key).toBe('page'); pages = values; return query;},
    abortSignal: async () => ({data: pageRows().filter(row => pages.includes(row.page)), error: null}),
    range: async (start: number, end: number) => ({data: pageRows().slice(start, end + 1), error: null}),
    maybeSingle: async () => {
      expect(table).toBe('sources');
      const {filename, storagePath, source} = fixture.books.get(filters.get('id')!)!;
      return {data: {filename, storage_path: storagePath, outline: source.outline, has_text: source.hasText,
        projects: null, version: 1}, error: null};
    },
  };
  return query;
}

beforeEach(() => {
  fixture.books.clear();
  fixture.rpc.mockReset();
  fixture.readSection.mockReset().mockImplementation(async (id: string, section: string) =>
    fixture.books.get(id)!.sections.find(row => row.id === section));
});

async function textBook(id: string, text: string, kind: TextKind) {
  const filename = 'book.' + kind;
  const source = splitTextSource(text, kind);
  const {sections: parsed} = await parseReaderDocument(new File([text], filename));
  const sections: StoredSection[] = [];
  function add(entries: ReaderSection[], parent_id: string | null) {
    for (const section of entries) {
      const key = id + '-' + section.id;
      sections.push({id: key, source_id: id, parent_id, ord: sections.length, kind: section.kind,
        title: section.title, anchor: section.label ?? section.id, label: section.number ?? null, body: '',
        page_from: null, page_to: null, words: section.words, minutes: section.minutes, structure_version: 1, active: true});
      add(section.children, key);
    }
  }
  add(parsed, null);
  fixture.books.set(id, {filename, storagePath: null, source, sections});
  return {source, parent: sections.find(section => section.title === 'Parent')!, sections};
}

function pageRow(parent: StoredSection, page: number, quote: string) {
  return {hit_id: String(page), book_id: parent.source_id, book_title: 'Book', section_id: parent.id, section_title: parent.title,
    layer: 'original', kind: 'page', anchor: null, page, snippet: '…' + quote + '…', quote, excerpt: null, rank: 62};
}

const markdown = '# Opening\n\nIntroduction.\n\n## Parent\n\nParent text.\n\n### Child\n\nWe study holomorphic residues.';
const latex = String.raw`\chapter{Opening}Introduction.\section{Parent}Parent text.\subsection{Child}\[\frac {x^{2}} {y}\]`;
const nestedCases = [
  {kind: 'md', text: markdown, query: 'holomorphic residues', quote: 'holomorphic residues', block: 'paragraph'},
  {kind: 'tex', text: latex, query: String.raw`\frac{x^2}{y}`, quote: String.raw`\frac {x^{2}} {y}`, block: 'equation'},
] as const;

it.each(nestedCases.flatMap(test => [false, true].map(library => ({...test, library}))))(
  'routes a $kind virtual page quote to the displayed child without saved bodies (library=$library)',
  async ({kind, text, query, quote, block, library}) => {
    const id = kind + '-' + library;
    const {source, parent, sections} = await textBook(id, text, kind);
    expect(source.outline.map(item => item.title)).toEqual(['Opening', 'Parent']);
    expect(source.pages[1].body).toContain(quote);
    const row = pageRow(parent, 2, quote);
    fixture.rpc.mockReturnValue({abortSignal: async () => ({data: [row], error: null})});

    const result = await readerSearchPage('owner', query, library ? null : id, 0, new AbortController().signal);
    const book = (await liveReader.book(id))!;
    const child = book.sections.find(section => section.title === 'Child')!;
    const {original} = await liveReader.section(book, child);
    const target = original.blocks.find(entry => entry.type === block)!;
    expect(sections.every(section => !section.body)).toBe(true);
    expect(fixture.rpc).toHaveBeenCalledWith('reader_search', {p_query: query, p_book: library ? null : id,
      p_offset: 0, p_limit: SEARCH_PAGE_SIZE + 1});
    expect(result.hits).toEqual([{id: '2', bookId: id, bookTitle: 'Book', sectionId: child.id, sectionTitle: 'Child',
      layer: 'original', kind: 'page', anchor: target.id, page: 2, snippet: row.snippet, quote, excerpt: undefined, rank: 62}]);
    expect(groupSearchHits(result.hits).map(group => group.sectionTitle)).toEqual(['Child']);
    expect(sectionPath(id, result.hits[0], 'original')).toBe(`/read/${id}/${child.id}?layer=original&anchor=${target.id}&page=2`);
  },
);

it.each([
  {name: 'across paragraphs', kind: 'md' as const, text: markdown.replace('holomorphic residues', 'holomorphic\n\nresidues'),
    quote: 'holomorphic\n\nresidues'},
  {name: 'on a hard-cut continuation', kind: 'md' as const,
    text: markdown.replace('We study', 'x'.repeat(MAX_PAGE_CHARS + 50) + ' followed by'), quote: 'holomorphic residues'},
  {name: 'in older LaTeX with no extension', kind: 'tex' as const, filename: 'Legacy source',
    text: latex.replace(String.raw`\[\frac {x^{2}} {y}\]`, 'We study holomorphic residues.'), quote: 'holomorphic residues'},
])('routes a unique child passage $name', async ({name, kind, text, filename, quote}) => {
  const {parent, source} = await textBook(name, text, kind);
  if (filename) fixture.books.get(name)!.filename = filename;
  const indexPage = source.pages.find(page => page.body.includes(quote))!.page;
  const row = pageRow(parent, indexPage, quote);
  fixture.rpc.mockReturnValue({abortSignal: async () => ({data: [row], error: null})});
  const {hits} = await readerSearchPage('owner', 'holomorphic residues', name, 0, new AbortController().signal);
  const book = (await liveReader.book(name))!;
  const child = book.sections.find(section => section.title === 'Child')!;
  const {original} = await liveReader.section(book, child);
  const target = original.blocks.find(block => block.type === 'paragraph')!;
  expect(hits.map(hit => [hit.sectionId, hit.anchor, hit.page])).toEqual([[child.id, target.id, indexPage]]);
});

it('keeps ambiguous and raw-only page matches at their existing destinations', async () => {
  const quote = 'holomorphic residues';
  const padding = 'Padding. '.repeat(1000).trim();
  const ambiguous = await textBook('ambiguous', markdown + '\n\n' + padding + '\n\n### Other child\n\nWe study ' + quote + '.', 'md');
  const raw = await textBook('raw', String.raw`\chapter{Opening}Introduction.\section{Parent}` +
    '\nParent text.\n\n% ' + quote + '\n\n' + padding +
    '\n\n\\subsection{Child}\nWe study ' + quote + '.', 'tex');
  expect(raw.source.pages[1].body).toContain('% ' + quote);
  expect(raw.source.pages.at(-1)!.body).toContain('We study ' + quote);
  const later = ambiguous.source.pages.at(-1)!;
  expect(later.page).toBeGreaterThan(2);
  expect(later.body).toContain('We study ' + quote);
  const rows = [pageRow(ambiguous.parent, 2, quote), pageRow(ambiguous.parent, later.page, quote), pageRow(raw.parent, 2, quote)];
  fixture.rpc.mockReturnValue({abortSignal: async () => ({data: rows, error: null})});
  const {hits} = await readerSearchPage('owner', quote, null, 0, new AbortController().signal);
  expect(hits.map(hit => [hit.sectionId, hit.anchor])).toEqual(rows.map(row => [row.section_id, undefined]));
  expect(fixture.readSection.mock.calls.map(([, id]) => id)).toEqual(ambiguous.sections.slice(1).map(section => section.id));
});

it('preserves physical pages, file-backed pages and other kinds while paginating the RPC rows', async () => {
  const quote = 'holomorphic residues';
  const {parent} = await textBook('controls', markdown, 'md');
  const source = fixture.books.get('controls')!;
  fixture.books.set('pdf', {...source, filename: 'book.pdf', storagePath: 'owner/book.pdf'});
  fixture.books.set('file', {...source, storagePath: 'owner/book.md'});
  const hit = pageRow(parent, 2, quote);
  const rows = [{...hit, book_id: 'pdf'}, {...hit, book_id: 'file'},
    ...Array.from({length: SEARCH_PAGE_SIZE - 1}, (_, index) => ({...hit, hit_id: 'saved-' + index,
      kind: ['answer', 'label', 'layer', 'section'][index % 4], page: null}))];
  fixture.rpc.mockReturnValue({abortSignal: async () => ({data: rows, error: null})});
  const result = await readerSearchPage('owner', quote, null, 10, new AbortController().signal);
  expect(result.hits.map(hit => [hit.bookId, hit.id, hit.kind, hit.sectionId, hit.anchor])).toEqual(
    rows.slice(0, SEARCH_PAGE_SIZE).map(row => [row.book_id, row.hit_id, row.kind, row.section_id, undefined]));
  expect(result.nextOffset).toBe(10 + SEARCH_PAGE_SIZE);
  expect(fixture.readSection).not.toHaveBeenCalled();
});
