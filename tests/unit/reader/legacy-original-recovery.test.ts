// @vitest-environment node
import {createClient} from '@supabase/supabase-js';
import {afterEach, expect, it, vi} from 'vitest';
import {sourceHash, storeOriginal} from '../../../supabase/functions/reader-import/source';
import {sourcePdf} from '../../../supabase/functions/reader-import/original';
import {MAX_PAGE_CHARS, splitTextSource} from '../../../src/pdf/text-source';
import {parseReaderDocument} from '../../../src/reader/doc';
import {liveReader} from '../../../src/features/reader/shared/liveReader';
import {textParts} from '../../../src/features/reader/shared/readingContent';

const owner = '11111111-1111-4111-8111-111111111111', path = '22222222-2222-4222-8222-222222222222';
const state = vi.hoisted(() => ({client: vi.fn(), generation: 1, pages: 0, section: {}}));
vi.mock('../../../src/data', () => ({getApi: () => ({getSourcePdfUrl: async (id: string) => 'https://fixture.test/signed/' + id})}));
vi.mock('../../../src/data/authBoundary', () => ({
  authOwner: () => owner, authGeneration: () => state.generation, authSignedOut: () => false, onAccountChange: () => {},
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null, deviceSessionId: () => null}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://fixture.test', supabasePublishableKey: 'fixture'}));
vi.mock('../../../src/data/live/client', () => ({liveClient: state.client}));
vi.mock('../../../src/data/reader', () => ({reader: {
  readBook: async (id: string) => ({source_id: id, title: 'Book', page_count: state.pages, structure_version: 1}),
  listSections: async () => ({rows: [{id: 'intro', ord: 0, parent_id: null, ...state.section}], nextOffset: null}),
  readPosition: async () => null, listProgress: async () => ({rows: [], nextOffset: null}),
  readSection: async () => ({body: 'Stored section fallback'}),
  listFigures: async () => ({rows: [], nextOffset: null}),
  listLayers: async () => ({rows: [{id: 'layer', layer: 'explained', body: 'Explanation', author: 'owner',
    refs: Array.from({length: state.pages}, (_, index) => ({kind: 'page', page: index + 1})), cleared: false}], nextOffset: null}),
}}));
afterEach(() => vi.unstubAllGlobals());

async function fixture(text: string, kind: 'tex' | 'md') {
  const id = crypto.randomUUID(), file = new File([text], 'source.' + kind);
  const indexed = splitTextSource(text, kind);
  const pages = indexed.pages.map(page => ({...page, transcribed_at: null as string | null}));
  state.pages = pages.length;
  const section = (await parseReaderDocument(file)).sections[0];
  state.section = {kind: section.kind, title: section.title, anchor: section.id};
  const row = {id, user_id: owner, project_id: path, sha256: await sourceHash(file), bytes: file.size, status: 'ready',
    filename: file.name, storage_path: null as string | null, kind: 'other', outline: indexed.outline, page_count: pages.length,
    has_text: true, projects: null, version: 3};
  const storage = {blob: null as Blob | null, attached: false, onDownload: () => {}};
  const mockFetch: typeof fetch = async (input, init) => {
    const {pathname, searchParams: query} = new URL(String(input)), method = init?.method ?? 'GET';
    if (pathname === '/signed/' + id) {
      storage.onDownload();
      return new Response(storage.blob);
    }
    if (pathname.startsWith('/storage/')) {
      expect(pathname).toBe('/storage/v1/object/sources/' + owner + '/' + id + '.pdf');
      if (method === 'GET') return new Response(storage.blob, {headers: {'content-type': 'application/pdf'}});
      expect(method).toBe('POST');
      expect(new Headers(init?.headers).get('x-upsert')).toBe('false');
      storage.blob = [...(init?.body as FormData).values()].find(value => value instanceof Blob) as Blob;
      return Response.json({Key: pathname});
    }
    const select = (record: object) => Object.fromEntries(Object.entries(record).filter(([key]) =>
      query.get('select')?.split(',').some(column => column.split('(')[0] === key)));
    if (pathname === '/rest/v1/action_changes') {
      expect(query.get('actions.user_id')).toBe('eq.' + owner);
      expect(query.get('row_pk')).toBe('eq.' + JSON.stringify({id}));
      expect(query.get('old')).toBe('cs.' + JSON.stringify({status: 'ready', storage_path: null}));
      expect(query.get('new')).toBe('cs.' + JSON.stringify({status: 'ready', storage_path: owner + '/' + id + '.pdf'}));
      return Response.json(storage.attached ? [{action_no: 1}] : []);
    }
    expect(query.get('user_id')).toBe('eq.' + owner);
    if (pathname === '/rest/v1/source_pages') {
      expect(query.get('source_id')).toBe('eq.' + id);
      return Response.json(pages.map(select));
    }
    expect(pathname).toBe('/rest/v1/sources');
    if (query.has('sha256')) expect(query.get('sha256')).toBe('eq.' + row.sha256);
    if (method === 'PATCH') {
      expect(query.get('status')).toBe('eq.ready');
      expect(query.get('version')).toBe('eq.3');
      expect(query.get('storage_path')).toBe('is.null');
      expect(query.get('sha256')).toBe('eq.' + row.sha256);
      Object.assign(row, JSON.parse(String(init?.body)), {version: 4});
      storage.attached = true;
    } else if (query.has('sha256')) expect(query.get('project_id')).toBe('eq.' + path);
    if (!query.has('project_id')) expect(query.get('id')).toBe('eq.' + id);
    return Response.json([select(row)]);
  };
  vi.stubGlobal('fetch', mockFetch);
  const db = createClient('https://fixture.test', 'fixture', {db: {retry: false}, global: {fetch: mockFetch}});
  state.client.mockReturnValue({from: db.from.bind(db), auth: {getSession: async () => ({
    data: {session: {user: {id: owner}, access_token: 'fixture'}}, error: null,
  })}});
  async function attach() {
    expect(await storeOriginal(db, owner, path, {file, extension: 'tex', filename: file.name, title: 'Book'})).toBe(id);
    expect(row.version).toBe(4);
    expect(row.bytes).toBe(storage.blob!.size);
  }
  async function read() {
    const book = (await liveReader.book(id))!;
    const {original, explained} = await liveReader.section(book, book.sections[0]);
    const parts = [...textParts(original.blocks)];
    return {book, original, parts, paragraphs: parts.map(part => part.text), citations: explained!.citations};
  }
  return {id, row, storage, pages, attach, read};
}

const tex = String.raw`\documentclass{article}
\newcommand{\C}{\mathbb{C}}
\begin{document}
\section{Intro}

Original prose.
\end{document}`;

it('reattaches the identical TeX file on its Path and restores setup around corrected pages only', async () => {
  const {pages, attach, read} = await fixture(tex, 'tex');
  pages[0].body = pages[0].body.replace('Original prose.', 'First correction.');
  pages[0].transcribed_at = '2026-12-19';
  expect((await read()).original.macros).not.toHaveProperty('\\C');
  await attach();
  const result = await read();
  expect(result.book.pdf).toBe(false);
  expect(result.original.macros['\\C']).toBe('\\mathbb{C}');
  expect(result.paragraphs).toContain('First correction.');
  expect(JSON.stringify(result.book.nativeOriginal)).not.toContain('Original prose.');
  pages[0].body = pages[0].body.replace('First correction.', 'Later correction.');
  expect((await read()).paragraphs).toContain('Later correction.');
});

it('does not trust an equal-size replacement with a different macro', async () => {
  const {row, storage, attach, read} = await fixture(tex, 'tex');
  await attach();
  storage.blob = sourcePdf(new Blob([tex.replace('mathbb{C}', 'mathbb{R}')]), 'tex');
  expect(storage.blob.size).toBe(row.bytes);
  const result = await read();
  expect(result.original.macros).not.toHaveProperty('\\C');
  expect(result.paragraphs).toContain('Original prose.');
});

it('rejects a changed session while reading the retained file', async () => {
  const {storage, attach, read} = await fixture(tex, 'tex');
  await attach();
  storage.onDownload = () => { state.generation++; };
  await expect(read()).rejects.toThrow('account changed');
});

const full = 'a'.repeat(MAX_PAGE_CHARS), tail = 'The second paragraph.';
it('restores a checksum-confirmed paragraph and preserves its page citation', async () => {
  const {read} = await fixture(full + '\r\n\r\n' + tail + '\r\n', 'md');
  const result = await read();
  expect(result.paragraphs).toEqual([full, tail]);
  expect(result.citations.find(item => item.label === 'p. 2')?.anchor).toBe(result.parts[1].block.id);
});

it('resolves mixed cuts only with a matching whole-file checksum', async () => {
  const {read} = await fixture(full + '\n\n' + full + tail, 'md');
  expect((await read()).paragraphs).toEqual([full, full + tail]);
});

it('keeps an inconclusive hard cut when leading lines were discarded', async () => {
  const {read} = await fixture('\n\n' + full + tail, 'md');
  expect((await read()).paragraphs).toEqual([full + tail]);
});

it('keeps a corrected page separate even if its current bytes could match the old continuous source', async () => {
  const {read, pages} = await fixture(full + tail, 'md');
  pages[1].transcribed_at = '2026-12-19';
  expect((await read()).paragraphs).toEqual([full, tail]);
  pages[1].body = 'Corrected text.';
  expect((await read()).paragraphs).toEqual([full, 'Corrected text.']);
});

it.each(['path', 'status', 'bytes'])('ignores legacy setup when the attachment %s does not match', async field => {
  const {row, attach, read} = await fixture(tex, 'tex');
  await attach();
  if (field === 'path') row.storage_path = owner + '/other.pdf';
  if (field === 'status') row.status = 'extracting';
  if (field === 'bytes') row.bytes++;
  const result = await read();
  expect(result.original.macros).not.toHaveProperty('\\C');
  expect(result.paragraphs).toContain('Original prose.');
});

it('keeps rendered PDF handling when the retained filename ends in .tex', async () => {
  const {id, storage, row} = await fixture(tex, 'tex');
  storage.blob = new Blob(['%PDF-1.6\n% rendered PDF\n'], {type: 'application/pdf'});
  row.storage_path = owner + '/' + id + '.pdf';
  row.bytes = storage.blob.size;
  const book = (await liveReader.book(id))!;
  expect(book.pdf).toBe(true);
  expect(book.nativeOriginal).toBeUndefined();
});

it('keeps the typed native document for a fresh import with a derived Markdown index', async () => {
  const {pages, storage, attach, read} = await fixture(tex, 'tex');
  await attach();
  storage.attached = false;
  pages[0].body = '## Intro\n\nDerived search text.';
  const result = await read();
  expect(result.original.macros['\\C']).toBe('\\mathbb{C}');
  expect(result.paragraphs).toContain('Original prose.');
});
