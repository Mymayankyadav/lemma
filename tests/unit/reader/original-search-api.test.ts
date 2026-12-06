import {beforeEach, expect, it, vi} from 'vitest';
import {DocumentBuilder} from '../../../src/reader/doc/document';
import {buildLatex} from '../../../src/reader/doc/latex';
import type {LiveReadingBook} from '../../../src/features/reader/shared/liveReader';
import {searchOriginalBooks} from '../../../src/features/reader/tools/readerSearchApi';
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
