// @vitest-environment node
import { expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { saveSourceText, sourceHash, SourceUploadConflict, storeOriginal } from '../../../supabase/functions/reader-import/source';
import { readerOriginal, sourcePdf } from '../../../supabase/functions/reader-import/original';

const owner = '11111111-1111-4111-8111-111111111111';
const pathId = '22222222-2222-4222-8222-222222222222';
const upload = { file: new Blob([String.raw`\documentclass{article}\begin{document}A paragraph.\end{document}`]),
  filename: 'paper.tex', title: 'Paper', extension: 'tex' as const };
const extracted = { pageCount: 1, outline: [], hasText: true, pages: [{ page: 1, label: '1', body: 'A paragraph.' }] };
type Row = Record<string, unknown> & { id: string; status: string; version: number };

function fixture() {
  const state = { online: true, row: null as Row | null, stored: null as Blob | null, inserts: 0, uploads: 0,
    pages: new Map<number, Record<string, unknown>>(), states: [] as string[], aborts: 0,
    beforeUpload: async () => {}, beforePages: async () => {} };
  const unavailable = () => Response.json({ message: 'Connection interrupted' }, { status: 503 });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? 'GET';
    if (!state.online) return unavailable();
    if (url.pathname.includes('/storage/v1/object/info/'))
      return state.stored ? Response.json({ size: state.stored.size }) : Response.json({ message: 'Not found' }, { status: 404 });
    if (url.pathname.startsWith('/storage/')) {
      if (method === 'GET') return state.stored
        ? new Response(state.stored, { headers: { 'Content-Type': 'application/pdf' } })
        : Response.json({ message: 'Not found' }, { status: 404 });
      expect(method).toBe('POST');
      expect(new Headers(init?.headers).get('x-upsert')).toBe('false');
      state.uploads++;
      await state.beforeUpload();
      if (!state.online) return unavailable();
      if (state.stored) return Response.json({ message: 'The resource already exists', statusCode: '409' }, { status: 409 });
      const body = init?.body;
      expect(body).toBeInstanceOf(FormData);
      state.stored = [...(body as FormData).values()].find(value => value instanceof Blob) as Blob;
      expect(url.pathname).toBe(`/storage/v1/object/sources/${owner}/${state.row!.id}.pdf`);
      return Response.json({ Key: url.pathname });
    }
    if (url.pathname.endsWith('/rpc/abort_source_import')) {
      state.aborts++;
      return Response.json(false);
    }
    if (url.pathname.endsWith('/source_pages')) {
      expect(new Headers(init?.headers).get('prefer')).toContain('resolution=ignore-duplicates');
      await state.beforePages();
      if (!state.online) return unavailable();
      for (const page of JSON.parse(String(init?.body))) if (!state.pages.has(page.page)) state.pages.set(page.page, page);
      return new Response(null, { status: 201 });
    }
    expect(url.pathname).toBe('/rest/v1/sources');
    if (method === 'POST') {
      if (state.row) return Response.json({ code: '23505', message: 'Duplicate source' }, { status: 409 });
      state.inserts++;
      state.row = { version: 1, storage_path: null, page_count: null, ...JSON.parse(String(init?.body)) };
      state.states.push(state.row!.status);
    }
    let match = state.row;
    for (const [key, filter] of url.searchParams) {
      if (filter.startsWith('eq.') && String(match?.[key]) !== filter.slice(3)) match = null;
      if (filter === 'is.null' && match?.[key] !== null) match = null;
    }
    if (method === 'PATCH' && match) {
      Object.assign(match, JSON.parse(String(init?.body)), { version: match.version + 1 });
      state.states.push(match.status);
    }
    const singular = new Headers(init?.headers).get('accept')?.includes('vnd.pgrst.object');
    return Response.json(singular ? match : match ? [match] : []);
  };
  return { state, db: createClient('https://fixture.test', 'fixture-key', { db: { retry: false }, global: { fetch } }) };
}

it.each(['upload', 'pages'])('resumes the same native reservation after losing connectivity during %s', async phase => {
  const { db, state } = fixture();
  const disconnect = async () => { state.online = false; };
  if (phase === 'upload') state.beforeUpload = disconnect;
  else state.beforePages = disconnect;
  await expect(storeOriginal(db, owner, pathId, upload, extracted)).rejects.toThrow('Connection interrupted');
  const id = state.row!.id;
  expect(state.row!.status).toBe(phase === 'upload' ? 'uploading' : 'extracting');
  state.online = true;
  state.beforeUpload = state.beforePages = async () => {};
  await expect(storeOriginal(db, owner, pathId, { ...upload, filename: 'different.tex' }, extracted)).rejects.toThrow('unfinished upload');
  await expect(storeOriginal(db, owner, pathId, upload, extracted)).resolves.toBe(id);
  expect(state.row).toMatchObject({ id, status: 'ready', page_count: 1, has_text: true, storage_path: `${owner}/${id}.pdf` });
  expect(state.pages.get(1)?.body).toBe('A paragraph.');
  expect(state.inserts).toBe(1);
  expect(state.uploads).toBe(2);
  expect(state.aborts).toBe(0);
});

it.each([false, true])('attaches a legacy ready TeX original while preserving its source and transcription (concurrent edit: %s)', async concurrent => {
  const { db, state } = fixture();
  const id = '33333333-3333-4333-8333-333333333333';
  const outline = [{ title: 'Saved transcription', page: 1, level: 0 }];
  state.row = { id, user_id: owner, project_id: pathId, sha256: await sourceHash(upload.file), status: 'ready', version: 3,
    title: 'My original title', short: 'kept', filename: 'legacy.latex', kind: 'other', bytes: upload.file.size,
    page_count: 2, has_text: true, outline, storage_path: null };
  state.pages.set(1, { body: 'Saved transcription.' });
  state.beforeUpload = async () => { if (concurrent) state.row!.version++; };
  if (concurrent) {
    await expect(storeOriginal(db, owner, pathId, upload, extracted)).rejects.toThrow('source changed');
    expect(state.row!.storage_path).toBeNull();
    state.beforeUpload = async () => {};
  }
  await expect(storeOriginal(db, owner, pathId, upload, extracted)).resolves.toBe(id);
  expect(state.row).toMatchObject({ id, status: 'ready', title: 'My original title', short: 'kept', filename: 'legacy.latex',
    kind: 'other', page_count: 2, has_text: true, outline, storage_path: `${owner}/${id}.pdf`, bytes: state.stored!.size });
  expect(await (await readerOriginal(state.stored!, 'legacy.latex')).text()).toBe(await upload.file.text());
  expect(state.pages.get(1)?.body).toBe('Saved transcription.');
  expect(state.inserts).toBe(0);
  expect(state.aborts).toBe(0);
});

it('refuses to reuse a ready legacy hash whose attachment is a different rendered PDF', async () => {
  const { db, state } = fixture();
  const id = await storeOriginal(db, owner, pathId, upload, extracted);
  const rendered = new Blob(['%PDF-1.7 A connector-attached rendering.'], { type: 'application/pdf' });
  state.stored = rendered;
  Object.assign(state.row!, { filename: 'legacy.tex', bytes: rendered.size });
  const before = structuredClone(state.row), uploads = state.uploads;
  await expect(storeOriginal(db, owner, pathId, upload, extracted)).rejects.toBeInstanceOf(SourceUploadConflict);
  expect(state.stored).toBe(rendered);
  expect(state.row).toEqual(before);
  expect(state.uploads).toBe(uploads);
  // A verified matching native original still reuses the ready Source.
  state.stored = sourcePdf(upload.file, 'tex');
  await expect(storeOriginal(db, owner, pathId, upload, extracted)).resolves.toBe(id);
  expect(state.uploads).toBe(uploads);
  expect(state.row).toEqual(before);
});

it.each(['ready', 'legacy', 'uploading'])('does not reuse or link a different same-size original in a %s reservation', async stateKind => {
  const { db, state } = fixture();
  const id = '33333333-3333-4333-8333-333333333333';
  const other = sourcePdf(new Blob([(await upload.file.text()).replace('A paragraph.', 'B paragraph.')]), 'tex');
  expect(other.size).toBe(sourcePdf(upload.file, 'tex').size);
  state.stored = other;
  state.row = { id, user_id: owner, project_id: pathId, sha256: await sourceHash(upload.file),
    status: stateKind === 'uploading' ? 'uploading' : 'ready', version: 3, filename: upload.filename, kind: 'book',
    bytes: stateKind === 'legacy' ? upload.file.size : other.size, page_count: null,
    storage_path: stateKind === 'ready' ? `${owner}/${id}.pdf` : null };
  const before = structuredClone(state.row);
  await expect(storeOriginal(db, owner, pathId, upload, extracted)).rejects.toBeInstanceOf(SourceUploadConflict);
  expect(state.row).toEqual(before);
  expect(state.stored).toBe(other);
  expect(state.pages.size).toBe(0);
  expect(state.aborts).toBe(0);
});

it('converges concurrent native retries without regressing readiness or overwriting a saved transcription', async () => {
  const { db, state } = fixture();
  let release!: () => void, entered!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  let pageCalls = 0;
  state.beforePages = async () => { if (++pageCalls === 1) { entered(); await held; } };
  const first = storeOriginal(db, owner, pathId, upload, extracted);
  await waiting;
  const second = await storeOriginal(db, owner, pathId, upload, extracted);
  expect(state.row!.status).toBe('ready');
  const outline = [{ title: 'Corrected transcription', page: 1, level: 0 }];
  Object.assign(state.row!, { outline, version: state.row!.version + 1 });
  state.pages.set(1, { ...state.pages.get(1), body: 'Saved by transcription.' });
  release();
  await expect(first).resolves.toBe(second);
  expect(state.row).toMatchObject({ status: 'ready', outline });
  expect(state.pages.get(1)?.body).toBe('Saved by transcription.');
  expect(state.states).toEqual(['uploading', 'extracting', 'ready']);
  expect(state.inserts).toBe(1);
  expect(state.aborts).toBe(0);
});

it('preserves first-open metadata when a transcription already populated the source', async () => {
  const { db, state } = fixture();
  const id = await storeOriginal(db, owner, pathId, upload, extracted);
  const outline = [{ title: 'Saved transcription', page: 1, level: 0 }];
  Object.assign(state.row!, { page_count: 2, outline });
  await saveSourceText(db, owner, id, extracted);
  expect(state.row).toMatchObject({ page_count: 2, outline });
});
