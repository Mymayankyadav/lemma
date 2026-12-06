import {expect, it, vi} from 'vitest';
import type {ReaderSection as StoredSection} from '../../../src/data/reader';
import {parseReaderDocument, type ReaderSection} from '../../../src/reader/doc';
import {splitTextSource, type TextKind} from '../../../src/pdf/text-source';
import {textParts} from '../../../src/features/reader/shared/readingContent';
import {indexSections, resolveReadingVisit, sectionPath} from '../../../src/features/reader/shared/readingModel';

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
  readSection: async () => ({body: 'Fallback should not replace the typed document'}),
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

async function openSource(id: string, text: string, kind: TextKind = 'md') {
  fixture.filename = 'source.' + kind;
  fixture.source = splitTextSource(text, kind);
  const document = await parseReaderDocument(new File([fixture.source.pages.map(page => page.body).join('\n\n')], fixture.filename));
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
