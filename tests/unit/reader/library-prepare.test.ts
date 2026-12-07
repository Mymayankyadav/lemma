// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { LemmaError } from '../../../src/data';
import { publishAuth } from '../../../src/data/authBoundary';
import type { ReaderSectionInput } from '../../../src/data/reader';
import { addToLibrary, prepareExisting } from '../../../src/features/reader/library/data';
import { libraryBooks, preparationStamp, scannedPageCount, SCANNED_STRUCTURE_ANCHOR, type LibrarySource } from '../../../src/features/reader/library/model';
import { pdfDocument } from '../../../supabase/functions/reader-import/pdf';
import { sourceHash } from '../../../supabase/functions/reader-import/source';
import * as sourceStorage from '../../../supabase/functions/reader-import/source';
import * as pdfIngest from '../../../src/pdf/ingest';
import { splitTextSource } from '../../../src/pdf/text-source';
import { parseReaderDocument } from '../../../src/reader/doc';
import { documentPages, markScanSections, pdfStructure, structureRows } from '../../../src/features/reader/library/structure';

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: new URL('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href,
}));

const mock = vi.hoisted(() => ({ pages: vi.fn(), original: vi.fn(), readBook: vi.fn(), listSections: vi.fn(), sectionAnchors: vi.fn(), command: vi.fn(),
  addSource: vi.fn(), getProject: vi.fn(), photoPdf: vi.fn(), quickSave: vi.fn(), libraryOwner: vi.fn(), deviceSession: vi.fn(), liveSource: vi.fn(), invokeArxiv: vi.fn() }));
vi.mock('../../../src/data', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data')>(), getApi: () => ({ mode: 'live', addSource: mock.addSource, getProject: mock.getProject }),
}));
vi.mock('../../../src/data/deviceSession', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/deviceSession')>(), readDeviceSession: mock.deviceSession,
}));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }));
vi.mock('../../../src/data/reader', () => ({ reader: { readBook: mock.readBook, listSections: mock.listSections, command: mock.command } }));
vi.mock('../../../src/features/reader/library/live', () => ({
  existingPages: mock.pages, originalFile: mock.original, sourceSectionAnchors: mock.sectionAnchors, libraryOwner: mock.libraryOwner,
  liveSource: mock.liveSource, invokeArxiv: mock.invokeArxiv,
}));
vi.mock('../../../src/features/reader/library/photoPdf', () => ({ photoPdf: mock.photoPdf }));
vi.mock('../../../src/data/quick-captures', () => ({ getQuickCaptureApi: () => ({ save: mock.quickSave }) }));

beforeEach(() => {
  mock.deviceSession.mockReturnValue(null);
  mock.listSections.mockImplementation(async () => ({ rows: writtenSections() ?? [], nextOffset: null }));
  mock.sectionAnchors.mockImplementation(async () => (writtenSections() ?? []).map(section => section.anchor));
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async () => {
    const book = await mock.readBook.mock.results.at(-1)?.value;
    return Response.json({ result: { status: 'ok', changed: [{ id: mock.command.mock.lastCall?.[0].target.source_id,
      version: book?.structure_version }] } });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetAllMocks(); publishAuth(null); });

it.each(['digital', 'scan', 'partly transcribed', 'partly transcribed arXiv', 'partly transcribed arXiv pending'])(
  'prepares every page of a confirmed source PDF: %s', async kind => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const partial = kind.startsWith('partly transcribed'), scan = kind === 'scan', arxiv = kind.includes('arXiv');
  const source: LibrarySource = {
    id: 'connector-original', projectId: path.id, path, filename: arxiv ? 'arXiv 2411.04120.pdf' : 'attached.pdf', storedName: 'connector-original.pdf',
    title: 'Attached book', short: 'attached', pageCount: partial ? 1 : 0, hasText: partial,
    status: partial && !kind.endsWith('pending') ? 'ready' : 'extracting', sha256: arxiv ? 'a'.repeat(64) : null,
    outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  const transcription = { page: 1, label: '1', body: 'Chapter 1 Foundations\n\nAuthoritative transcription.' };
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ pageCount: source.pageCount, hasText: partial, transcribedPages: partial ? [1] : [],
    outline: [], pages: partial ? [transcription] : [] });
  mock.original.mockResolvedValue(new File(['Mocked at the PDF ingest boundary.'], source.filename, { type: 'application/pdf' }));
  vi.spyOn(pdfIngest, 'ingest').mockResolvedValue({ pageCount: 2, hasText: !scan, outline: [], pages: [
    { page: 1, label: '1', body: scan ? '' : 'Chapter 1 Foundations\n\nRaw first-page text.' },
    { page: 2, label: '2', body: scan ? '' : 'Chapter 2 Applications\n\nTheorem 2.1 (Boundary): Every set qualifies.' },
  ] });
  const metadata = vi.fn(), pages = vi.fn();
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/source_pages')) {
      pages(JSON.parse(String(init?.body)));
      expect(new Headers(init?.headers).get('prefer')).toContain('resolution=ignore-duplicates');
      return new Response(null, { status: 201 });
    }
    expect(url.searchParams.get('page_count')).toBe(`eq.${source.pageCount}`);
    expect(url.searchParams.get('status')).toBe(`eq.${source.status}`);
    metadata(JSON.parse(String(init?.body)));
    return Response.json({ id: source.id });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });

  await expect(prepareExisting(source, vi.fn())).resolves.toMatchObject({ sourceId: source.id, transcription: scan });
  expect(mock.original).toHaveBeenCalledExactlyOnceWith(source);
  expect(metadata).toHaveBeenCalledWith(expect.objectContaining({ page_count: 2, has_text: !scan,
    ...(source.status === 'extracting' ? { status: 'ready' } : {}) }));
  if (scan) expect(writtenSections()).toEqual([expect.objectContaining({ title: 'Original pages', page_from: 1, page_to: 2 })]);
  else expect(writtenSections()).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: 'Foundations' }), expect.objectContaining({ title: 'Applications' }),
    expect.objectContaining({ title: 'Theorem 2.1 Boundary' }),
  ]));
  if (partial) {
    expect(pages.mock.calls[0][0][0].body).toBe(transcription.body);
    expect(writtenSections().find(section => section.title === 'Foundations')?.body).toContain('Authoritative transcription.');
    expect(writtenSections().map(section => section.body).join('\n')).not.toContain('Raw first-page text.');
  }
});

it.each(['during extraction', 'after the metadata snapshot'])('preserves a concurrent transcription %s', async timing => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const initial: LibrarySource = { id: 'concurrent-scan', projectId: path.id, path, filename: 'scan.pdf', storedName: 'concurrent-scan.pdf',
    title: 'Concurrent scan', short: 'scan', pageCount: 0, hasText: false, status: 'extracting', sha256: null,
    outline: [], createdAt: '2026-12-05T00:00:00Z' };
  let current = { ...initial }, transcribed = false;
  const transcription = { page: 1, label: '1', body: 'Chapter 1 Foundations\n\nCommitted transcription.' };
  const saveTranscription = () => { transcribed = true; current = { ...current, pageCount: 1, hasText: true }; };
  mock.liveSource.mockImplementation(async () => ({ ...current }));
  mock.pages.mockImplementation(async () => ({ pageCount: current.pageCount, hasText: transcribed, outline: [],
    pages: transcribed ? [transcription] : [], transcribedPages: transcribed ? [1] : [] }));
  mock.original.mockResolvedValue(new File(['Mocked PDF extraction.'], initial.filename, { type: 'application/pdf' }));
  vi.spyOn(pdfIngest, 'ingest').mockImplementation(async () => {
    if (timing === 'during extraction' && !transcribed) saveTranscription();
    return { pageCount: 2, hasText: false, outline: [], pages: [
      { page: 1, label: '1', body: '' }, { page: 2, label: '2', body: '' },
    ] };
  });
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/source_pages')) {
      if (timing === 'after the metadata snapshot' && !transcribed) saveTranscription();
      return new Response(null, { status: 201 });
    }
    const matches = url.searchParams.get('page_count') === `eq.${current.pageCount}` &&
      url.searchParams.get('status') === `eq.${current.status}` && url.searchParams.get('has_text') === `eq.${current.hasText}`;
    if (!matches) return Response.json(null);
    const patch = JSON.parse(String(init?.body));
    current = { ...current, pageCount: patch.page_count, status: patch.status ?? current.status, hasText: patch.has_text };
    return Response.json({ id: current.id });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });

  if (timing === 'after the metadata snapshot') {
    await expect(prepareExisting(initial, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
    expect(mock.command).not.toHaveBeenCalled();
  }
  await expect(prepareExisting(initial, vi.fn())).resolves.toMatchObject({ sourceId: initial.id });
  expect(current).toMatchObject({ status: 'ready', pageCount: 2, hasText: true });
  expect(writtenSections()[0]).toMatchObject({ page_to: 2, body: expect.stringContaining('Committed transcription.') });
  expect(scannedPageCount(writtenSections().map(section => section.anchor))).toBe(1);
});

it.each([['connector', 'during indexing'], ['connector', 'during structure preparation'], ['browser', 'during structure preparation'],
  ['transcription', 'during structure preparation']])(
  'rejects a %s source’s same-page transcription correction %s before first replacement', async (upload, timing) => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'corrected-scan', projectId: path.id, path,
    filename: upload === 'transcription' ? '' : 'scan.pdf', storedName: upload === 'transcription' ? undefined : 'corrected-scan.pdf',
    title: 'Corrected scan', short: 'scan', pageCount: 1, hasText: true, status: 'ready', sha256: upload === 'browser' ? 'a'.repeat(64) : null,
    outline: [], createdAt: '2026-12-05T00:00:00Z' };
  let body = 'Chapter 1 Foundations\n\nA finite set has infinitely many elements.';
  const correction = 'Chapter 1 Foundations\n\nA finite set has finitely many elements.';
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockImplementation(async () => ({ pageCount: 1, hasText: true, outline: [], transcribedPages: [1],
    pages: [{ page: 1, label: '1', body }] }));
  mock.original.mockResolvedValue(new File(['Mocked PDF extraction.'], source.filename, { type: 'application/pdf' }));
  vi.spyOn(pdfIngest, 'ingest').mockResolvedValue({ pageCount: 1, hasText: false, outline: [],
    pages: [{ page: 1, label: '1', body: '' }] });
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async (input) => {
    if (new URL(String(input)).pathname.endsWith('/source_pages')) {
      if (timing === 'during indexing') body = correction;
      return new Response(null, { status: 201 });
    }
    return Response.json({ id: source.id });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockImplementation(async () => { if (timing === 'during structure preparation') body = correction; return null; });
  mock.command.mockResolvedValue({ status: 'ok' });

  await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  expect(mock.command).not.toHaveBeenCalled();
  expect(body).toBe(correction);
  await expect(prepareExisting(source, vi.fn())).resolves.toMatchObject({ sourceId: source.id });
  expect(writtenSections()[0].body).toContain('has finitely many elements');
  expect(writtenSections()[0].body).not.toContain('has infinitely many elements');
  if (upload !== 'connector') expect(mock.original).not.toHaveBeenCalled();
});

it.each(['correction during write', 'lost write response', 'offline verification', 'correction during retry lookup', 'newer outline before retry', 'newer outline during retry'])(
  'recovers an unverified first structure without overwriting another editor: %s', async timing => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'write-race', projectId: path.id, path, filename: 'scan.pdf', storedName: 'scan.pdf',
    title: 'Scanned book', short: 'scan', pageCount: 2, hasText: true, status: 'ready', sha256: 'a'.repeat(64),
    outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const wrong = 'Chapter 2 Applications\n\nA finite set has infinitely many elements.';
  const correct = 'Chapter 2 Applications\n\nA finite set has finitely many elements.';
  let body = wrong, version = 0, failVerification = timing === 'offline verification';
  let changeDuringRetry = timing === 'correction during retry lookup';
  let saved: ReaderSectionInput[] = [];
  const receipts = new Map<string, { status: string; changed: { id: string; version: number }[] }>();
  mock.pages.mockImplementation(async () => {
    if (version && failVerification) { failVerification = false; throw new Error('Offline during verification'); }
    return { pageCount: 2, hasText: true, outline: [], transcribedPages: [1, 2], pages: [
      { page: 1, label: '1', body: 'Chapter 1 Foundations\n\nThis chapter stays unchanged.' }, { page: 2, label: '2', body },
    ] };
  });
  mock.readBook.mockImplementation(async () => {
    if (version && changeDuringRetry) { changeDuringRetry = false; body = correct; }
    return version ? { structure_version: version } : null;
  });
  mock.sectionAnchors.mockImplementation(async () => saved.map(section => section.anchor));
  mock.listSections.mockImplementation(async () => ({ nextOffset: null, rows: saved.map(section => ({ ...section,
    minutes: { crash: section.minutes?.crash, explained: section.minutes?.explained, original: section.minutes?.original },
  })) }));
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async input => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/rest/v1/command_receipts');
    expect(url.searchParams.get('user_id')).toBe('eq.owner');
    expect(url.searchParams.get('resource')).toBe('eq.reader_sections');
    return Response.json({ result: receipts.get(url.searchParams.get('operation_id')!.slice(3)) });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    if (version && timing === 'newer outline during retry') {
      version = 300;
      saved[1] = { ...saved[1], body: 'An outline edited by the owner.' };
      return { status: 'conflict', changed: [], conflict: { currentVersion: version } };
    }
    const first = version === 0;
    version = first ? 73 : 190;
    if (!first || !changeDuringRetry) body = correct;
    saved = input.patch.sections;
    const receipt = { status: 'ok', changed: [{ id: source.id, version }] };
    receipts.set(input.operationId, receipt);
    if (first && (timing === 'lost write response' || changeDuringRetry)) throw new Error('Write response lost');
    return receipt;
  });

  if (timing === 'lost write response' || changeDuringRetry) await expect(prepareExisting(source, vi.fn())).rejects.toThrow('Write response lost');
  else if (timing === 'offline verification') await expect(prepareExisting(source, vi.fn())).rejects.toThrow('Offline during verification');
  else await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  expect(saved[1].body).toContain('has infinitely many elements');
  expect(preparationStamp(saved.map(section => section.anchor))).toMatchObject({ operationId: mock.command.mock.calls[0][0].operationId });
  expect(scannedPageCount(saved.map(section => section.anchor))).toBe(2);
  const unchanged = { ...saved[0] };
  if (timing === 'newer outline before retry') {
    version = 250;
    saved[1] = { ...saved[1], body: 'An outline edited by the owner.' };
  }
  if (timing === 'correction during retry lookup') await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  await expect(prepareExisting(source, vi.fn())).resolves.toMatchObject({ sourceId: source.id });
  expect(saved[0]).toEqual(unchanged);
  if (timing.startsWith('newer outline')) {
    expect(saved[1].body).toBe('An outline edited by the owner.');
    expect(mock.command).toHaveBeenCalledTimes(timing.endsWith('before retry') ? 1 : 2);
  } else {
    expect(saved[1].body).toContain('has finitely many elements');
    expect(saved[1].body).not.toContain('has infinitely many elements');
    expect(mock.command.mock.calls[1][0].expectedVersion).toBe(73);
    expect(mock.command.mock.calls[1][0].operationId).not.toBe(mock.command.mock.calls[0][0].operationId);
    await prepareExisting(source, vi.fn());
    expect(mock.command).toHaveBeenCalledTimes(2);
  }
});

it('retires a removed heading when first-Read recovery changes no remaining section content', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'removed-heading', projectId: path.id, path, filename: 'notes.md', title: 'Notes', short: 'notes',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const corrected = '# Foundations\n\nThe first section is unchanged.';
  let body = corrected + '\n\n# Mistaken Heading', version = 0;
  let saved: ReaderSectionInput[] = [];
  mock.pages.mockImplementation(async () => ({ pageCount: 1, hasText: true, outline: [], transcribedPages: [1],
    pages: [{ page: 1, label: '1', body }] }));
  mock.readBook.mockImplementation(async () => version ? { structure_version: version } : null);
  mock.sectionAnchors.mockImplementation(async () => saved.map(section => section.anchor));
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    saved = input.patch.sections; body = corrected; version = version ? 190 : 73;
    return { status: 'ok', changed: [{ id: source.id, version }] };
  });
  await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  expect(saved.map(section => section.title)).toEqual(['Foundations', 'Mistaken Heading']);
  const firstId = saved[0].id;
  const unchanged = structuredClone(saved[0]);
  await prepareExisting(source, vi.fn());
  expect(saved.map(section => section.title)).toEqual(['Foundations']);
  expect(saved[0].id).toBe(firstId);
  expect(saved[0]).toEqual(unchanged);
  await prepareExisting(source, vi.fn());
  expect(mock.command).toHaveBeenCalledTimes(2);
});

it.each(['lost response', 'correction during deletion', 'restored fingerprint', 'retired marker', 'owner edit', 'owner clear', 'successive deletions'])(
  'recovers deletion-only preparation through trusted receipts and preserves chapter inputs: %s', async mode => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'deletion-chain', projectId: path.id, path, filename: 'notes.md', title: 'Notes', short: 'notes',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const base = '# Foundations\n\nThis section stays unchanged.';
  const extra = base + '\n\n# Mistaken Heading';
  const expanded = mode === 'successive deletions' ? extra + '\n\n# Another Mistake' : extra;
  let body = base, version = 0;
  const saved = new Map<string, ReaderSectionInput & { active: boolean }>();
  const receipts = new Map<string, { status: string; changed: { id: string; version: number }[] }>();
  const activeRows = () => [...saved.values()].filter(section => section.active).map(({ active: _active, ...section }) => section);
  mock.pages.mockImplementation(async () => ({ pageCount: 1, hasText: true, outline: [], transcribedPages: [1],
    pages: [{ page: 1, label: '1', body }] }));
  mock.readBook.mockImplementation(async () => version ? { structure_version: version } : null);
  mock.listSections.mockImplementation(async () => ({ rows: activeRows(), nextOffset: null }));
  mock.sectionAnchors.mockImplementation(async (_source, includeRetired) =>
    [...saved.values()].filter(section => includeRetired || section.active).map(section => section.anchor));
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async input => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/rest/v1/command_receipts');
    expect(url.searchParams.get('user_id')).toBe('eq.owner');
    expect(url.searchParams.get('resource')).toBe('eq.reader_sections');
    expect(url.searchParams.get('trusted_writer_version')).toBe('eq.1');
    return Response.json({ result: receipts.get(url.searchParams.get('operation_id')!.slice(3)) });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    const call = mock.command.mock.calls.length;
    for (const section of saved.values()) section.active = false;
    for (const section of input.patch.sections) saved.set(section.id, { ...structuredClone(section), active: true });
    version = [73, 190, 300, 450, 610][call - 1];
    const receipt = { status: 'ok', changed: [{ id: source.id, version }] };
    receipts.set(input.operationId, receipt);
    if (call === 2) body = mode === 'successive deletions' ? extra : base;
    if (call === 3) {
      if (mode === 'lost response') throw new Error('Deletion response lost');
      if (mode === 'correction during deletion') body = base.replace('unchanged', 'corrected during the command');
      if (mode === 'restored fingerprint') body = extra;
      if (mode === 'successive deletions') body = base;
    }
    return receipt;
  });
  await prepareExisting(source, vi.fn());
  const survivor = structuredClone(activeRows()[0]);
  body = expanded;
  await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  expect(preparationStamp([...saved.values()].map(section => section.anchor))?.operationId).toBe(mock.command.mock.calls[1][0].operationId);
  const deleting = prepareExisting(source, vi.fn());
  if (mode === 'lost response') await expect(deleting).rejects.toThrow('Deletion response lost');
  else if (['correction during deletion', 'restored fingerprint', 'successive deletions'].includes(mode))
    await expect(deleting).rejects.toMatchObject({ code: 'conflict' });
  else await deleting;
  expect(activeRows()[0]).toEqual(survivor);
  if (mode === 'retired marker') body = base.replace('unchanged', 'corrected after reopening');
  if (mode === 'owner edit' || mode === 'owner clear') {
    version = 999;
    for (const section of saved.values()) if (section.active) {
      if (mode === 'owner clear') section.active = false;
      else section.body = 'An independently edited owner chapter.';
    }
    body = base.replace('unchanged', 'corrected after the owner edit');
  }
  await prepareExisting(source, vi.fn());
  const calls = mock.command.mock.calls.length;
  if (mode === 'owner clear') { expect(activeRows()).toEqual([]); expect(calls).toBe(3); }
  else if (mode === 'owner edit') { expect(activeRows()[0].body).toBe('An independently edited owner chapter.'); expect(calls).toBe(3); }
  else if (mode === 'restored fingerprint') expect(activeRows().map(section => section.title)).toEqual(['Foundations', 'Mistaken Heading']);
  else if (mode === 'correction during deletion' || mode === 'retired marker') expect(activeRows()[0].body).toContain('corrected');
  else { expect(activeRows()).toEqual([survivor]); expect(calls).toBe(mode === 'successive deletions' ? 4 : 3); }
  await prepareExisting(source, vi.fn());
  expect(mock.command).toHaveBeenCalledTimes(calls);
});

it.each(['tex', 'md', 'epub'])('prepares a rendered PDF attached to a legacy %s source through PDF extraction', async extension => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'rendered-tex', projectId: path.id, path, filename: `notes.${extension}`, storedName: 'rendered-tex.pdf',
    title: 'Notes', short: 'notes', pageCount: 1, hasText: true, status: 'ready', sha256: 'a'.repeat(64), outline: [], createdAt: '2026-12-05T00:00:00Z' };
  mock.original.mockResolvedValue(new File(['%PDF-1.4 mocked extraction'], `notes.${extension}.pdf`, { type: 'application/pdf' }));
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: true, outline: [], transcribedPages: [],
    pages: [{ page: 1, label: '1', body: String.raw`\section{Probability} Legacy text.` }] });
  const extraction = vi.spyOn(pdfIngest, 'ingest').mockResolvedValue({ pageCount: 2, hasText: true,
    outline: [{ title: 'Probability', page: 1, level: 0 }], pages: [
      { page: 1, label: '1', body: 'Probability of independent events.' }, { page: 2, label: '2', body: 'Another physical page.' },
    ] });
  const metadata = vi.fn();
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/sources')) metadata(JSON.parse(String(init?.body)));
    return Response.json({ id: source.id });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockResolvedValue(null); mock.command.mockResolvedValue({ status: 'ok' });
  await prepareExisting(source, vi.fn());
  expect(extraction).toHaveBeenCalledOnce();
  expect(writtenSections()[0]).toMatchObject({ title: 'Probability', page_to: 2, body: expect.stringContaining('independent events') });
  expect(writtenSections()[0].body).not.toContain('%PDF-');
  expect(metadata).not.toHaveBeenCalled();
});

it.each([
  { extension: 'tex', transcribedPages: [], pending: false },
  { extension: 'tex', transcribedPages: [1, 2], pending: false },
  { extension: 'md', transcribedPages: [1, 2], pending: true },
  { extension: 'pdf', transcribedPages: [1, 2], pending: false },
  { extension: 'pdf', transcribedPages: [1, 2], pending: true },
])('keeps rendered PDF bounds physical and preserves editable legacy index rows: %j', async ({ extension, transcribedPages, pending }) => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const outline = [{ title: 'Probability', page: 1, level: 1 }, { title: 'Examples', page: 2, level: 1 }];
  const source: LibrarySource = { id: 'rendered-physical', projectId: path.id, path, filename: `notes.${extension}`, storedName: 'rendered-physical.pdf',
    title: 'Notes', short: 'notes', pageCount: 2, hasText: true, status: pending ? 'extracting' : 'ready', sha256: extension === 'pdf' ? null : 'a'.repeat(64), outline, createdAt: '2026-12-05T00:00:00Z' };
  const pages = [
    { page: 1, label: '1', body: transcribedPages.length ? 'Chapter 1 Probability\n\nAuthoritative physical transcription.' : '\\section{Probability} Legacy text.' },
    { page: 2, label: '2', body: '\\section{Examples} Archival logical page only.' },
  ];
  mock.original.mockResolvedValue(new File(['%PDF-1.4 mocked extraction'], 'notes.tex.pdf', { type: 'application/pdf' }));
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, outline, transcribedPages, pages });
  vi.spyOn(pdfIngest, 'ingest').mockResolvedValue({ pageCount: 1, hasText: true, outline: [],
    pages: [{ page: 1, label: '1', body: 'Chapter 1 Probability\n\nPhysical PDF content.' }] });
  const metadata = vi.fn(), archival = new Map(pages.map(page => [page.page, page.body]));
  const storedSource = { page_count: 2, outline, status: source.status };
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async (input, init) => {
    expect(init?.method).not.toBe('DELETE');
    const url = new URL(String(input)), body = JSON.parse(String(init?.body));
    if (url.pathname.endsWith('/source_pages')) {
      expect(new Headers(init?.headers).get('prefer')).toContain('resolution=ignore-duplicates');
      for (const page of body) if (!archival.has(page.page)) archival.set(page.page, page.body);
      return new Response(null, { status: 201 });
    }
    expect(url.searchParams.get('page_count')).toBe('eq.2');
    metadata(body);
    Object.assign(storedSource, body);
    return Response.json({ id: source.id });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockResolvedValue(null); mock.command.mockResolvedValue({ status: 'ok' });
  await prepareExisting(source, vi.fn());
  if (pending) expect(metadata).toHaveBeenCalledWith({ status: 'ready' });
  else expect(metadata).not.toHaveBeenCalled();
  expect(storedSource).toEqual({ page_count: 2, outline, status: 'ready' });
  expect(writtenSections().every(section => section.page_from === 1 && section.page_to === 1)).toBe(true);
  expect(writtenSections().map(section => section.body).join('\n')).toContain(transcribedPages.length ? 'Authoritative physical transcription.' : 'Physical PDF content.');
  expect(writtenSections().map(section => section.body).join('\n')).not.toContain('Archival logical page only.');
  expect(archival).toEqual(new Map(pages.map(page => [page.page, page.body])));
  expect(archival.has(2)).toBe(true);
  expect(storedSource.page_count).toBeGreaterThanOrEqual(2);
  expect(preparationStamp(writtenSections().map(section => section.anchor))?.physicalPageCount).toBe(1);
});

it.each(['duplicate', 'old bounds', 'old content', 'old deletion', 'owner edit', 'missing PDF', 'invalid PDF'])(
  'uses the attached PDF when identical Markdown is imported again: %s', async mode => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const text = '# Probability\n\nProbability of independent events.\n\n# Examples\n\nA die is rolled.';
  const file = new File([text], 'notes.md', { type: 'text/markdown' }), indexed = splitTextSource(text, 'md');
  expect(indexed.pageCount).toBe(2);
  const source: LibrarySource = { id: 'rendered-markdown-retry', projectId: path.id, path, filename: file.name,
    storedName: 'rendered-markdown-retry.pdf', title: 'Notes', short: 'notes', status: 'ready',
    pageCount: indexed.pageCount, hasText: true, sha256: await sourceHash(file), outline: indexed.outline,
    createdAt: '2026-12-06T00:00:00Z' };
  const drawing = mode === 'old deletion' ? 'BT /F1 12 Tf 40 650 Td (Probability) Tj 0 -20 Td (Probability of independent events.) Tj ET\n'
    : 'BT /F1 12 Tf 40 650 Td (Chapter 1 Probability) Tj 0 -20 Td (Probability of independent events.) Tj 0 -30 Td (Chapter 2 Examples) Tj 0 -20 Td (A die is rolled.) Tj ET\n';
  const drawings = mode === 'old content' ? [drawing, ''] : [drawing], n = drawings.length, font = 3 + n;
  const pdf = new File([pdfDocument([
    [`<< /Type /Catalog /Pages 2 0 R ${mode === 'old deletion' ? `/Outlines ${4 + 2 * n} 0 R` : ''} >>`],
    [`<< /Type /Pages /Count ${n} /Kids [${drawings.map((_, index) => `${3 + index} 0 R`).join(' ')}] >>`],
    ...drawings.map((_, index) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + n + index} 0 R >>`]),
    ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
    ...drawings.map(content => [`<< /Length ${content.length} >>\nstream\n${content}endstream`]),
    ...(mode === 'old deletion' ? [
      [`<< /Type /Outlines /First ${5 + 2 * n} 0 R /Last ${5 + 2 * n} 0 R /Count 1 >>`],
      [`<< /Title (Probability) /Parent ${4 + 2 * n} 0 R /Dest [3 0 R /Fit] >>`],
    ] : []),
  ], 1)], 'notes.md.pdf', { type: 'application/pdf' });
  mock.original.mockResolvedValue(mode === 'missing PDF' ? null : mode === 'invalid PDF' ? file : pdf);
  mock.pages.mockResolvedValue({ ...indexed, transcribedPages: mode === 'old deletion' ? [1] : [] }); mock.liveSource.mockResolvedValue(source);
  mock.addSource.mockImplementation(async () => { throw new LemmaError('conflict', 'Already added'); });
  mock.getProject.mockResolvedValue({ sources: [{ ...source, storedName: undefined }] });
  let version = 0, stored: ReaderSectionInput[] = [];
  const receipts = new Map<string, { status: string; actionNo: number; changed: { id: string; version: number }[] }>();
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/action_changes')) return Response.json(null);
    expect(url.pathname.endsWith('/command_receipts')).toBe(true);
    const result = receipts.get((url.searchParams.get('operation_id') ?? '').slice(3));
    return Response.json(result ? { result } : null);
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockImplementation(async () => version ? { structure_version: version } : null);
  mock.listSections.mockImplementation(async () => ({ rows: stored, nextOffset: null }));
  mock.sectionAnchors.mockImplementation(async () => stored.map(section => section.anchor));
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    stored = input.patch.sections; version++;
    const receipt = { status: 'ok', actionNo: 500 + version, changed: [{ id: source.id, version }] };
    receipts.set(input.operationId, receipt); return receipt;
  });
  if (mode.startsWith('old ') || mode === 'owner edit') {
    stored = await structureRows(await pdfStructure(indexed), source.id, mode === 'old deletion');
    if (mode === 'old deletion') markScanSections(stored, [1]);
    const snapshot = JSON.stringify(mode === 'old deletion' ? [indexed.pages[0]] : []);
    const operation = crypto.randomUUID(), fingerprint = await sourceHash(new File([snapshot], 'snapshot'));
    stored[0].anchor = `lemma:prepared:0:${operation}:${fingerprint}:pdf-pages:2:${stored[0].anchor}`;
    receipts.set(operation, { status: 'ok', actionNo: 501, changed: [{ id: source.id, version: 1 }] });
    version = mode === 'owner edit' ? 2 : 1;
  }
  const before = structuredClone(stored), indexBefore = structuredClone(indexed);
  const add = () => addToLibrary({ kind: 'file', path, file }, vi.fn());
  if (mode === 'missing PDF' || mode === 'invalid PDF') {
    await expect(add()).rejects.toMatchObject({ code: 'invalid' });
    expect(mock.command).not.toHaveBeenCalled(); return;
  }
  await add();
  expect(mock.original).toHaveBeenCalledWith(source);
  expect(indexed).toEqual(indexBefore);
  if (mode === 'owner edit') {
    expect(stored).toEqual(before); expect(mock.command).not.toHaveBeenCalled(); return;
  }
  expect(mock.command).toHaveBeenCalledTimes(1);
  expect(stored.map(section => section.title)).toEqual(mode === 'old deletion' ? ['Probability'] : ['Probability', 'Examples']);
  expect(stored.every(section => section.page_from === 1 && (section.page_to ?? 0) <= n)).toBe(true);
  if (mode === 'old deletion') {
    expect(stored[0]).toMatchObject({ id: before[0].id, body: before[0].body });
    const book = libraryBooks({ sources: [source], layers: [], positions: [], progress: [], sections: stored.map(section => ({
      id: section.id, sourceId: source.id, parentId: section.parent_id ?? null, ord: section.ord, kind: section.kind,
      title: section.title, anchor: section.anchor, pageFrom: section.page_from, pageTo: section.page_to,
    })) }).books[0];
    expect(book).toMatchObject({ pageCount: 1, scanPageCount: 1, awaitingTranscription: false });
  } else expect(stored[1].body).toContain('# Chapter 2 Examples');
  expect(preparationStamp(stored.map(section => section.anchor))?.physicalPageCount).toBe(n);
  const corrected = structuredClone(stored);
  await prepareExisting(source, vi.fn());
  expect(stored).toEqual(corrected); expect(mock.command).toHaveBeenCalledTimes(1);
});

it('first Read keeps a long indexed Markdown line within its original chapter', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const body = '# Foundations\n\n' + 'A'.repeat(8_000) + '# This is prose\n\nExample.';
  const indexed = splitTextSource(body, 'md');
  const source: LibrarySource = { id: 'markdown', projectId: path.id, path, filename: 'book.md', title: 'Book', short: 'book',
    pageCount: indexed.pageCount, hasText: true, status: 'ready', outline: indexed.outline, createdAt: '2026-12-05T00:00:00Z' };
  mock.pages.mockResolvedValue({ ...indexed, transcribedPages: [] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });
  await prepareExisting(source, vi.fn());
  const expected = await structureRows(await parseReaderDocument(new File([body], source.filename)), source.id);
  // Persisted text rows use stable reconciliation identities and spaced order.
  expected[0].id = 'c7102f02-5d6f-8dff-a37c-d284c049cfa1';
  expected[0].ord = 1023;
  expect(writtenSections().map(({ anchor: _anchor, ...row }) => row)).toEqual(expected.map(({ anchor: _anchor, ...row }) => row));
  expect(writtenSections().map(section => section.title)).toEqual(['Foundations']);
});

it.each(['new', 'legacy sequential'].flatMap(layout => [
  { layout, insertedTitle: 'Preface', existingTitle: 'Applications' },
  { layout, insertedTitle: 'Applications', existingTitle: 'Probability' },
]))('keeps reading positions and progress after inserting $insertedTitle and keeping $existingTitle ($layout IDs)',
async ({ layout, insertedTitle, existingTitle }) => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'text-identity', projectId: path.id, path, filename: 'book.md', title: 'Book', short: 'book',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z' };
  let body = '# Foundations\n\nFinite sets.\n\n# Applications\n\nDiscrete random variables.';
  let version = 0, saved: ReaderSectionInput[] = [];
  const receipts = new Map<string, unknown>();
  mock.pages.mockImplementation(async () => ({ pageCount: 1, hasText: true, outline: [], transcribedPages: [1],
    pages: [{ page: 1, label: '1', body }] }));
  mock.readBook.mockImplementation(async () => version ? { structure_version: version } : null);
  mock.sectionAnchors.mockImplementation(async () => saved.map(section => section.anchor));
  mock.listSections.mockImplementation(async () => ({ rows: saved, nextOffset: null }));
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async input => {
    const operation = new URL(String(input)).searchParams.get('operation_id')!.slice(3);
    return Response.json({ result: receipts.get(operation) });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    version += 17; saved = input.patch.sections;
    const receipt = { status: 'ok', changed: [{ id: source.id, version }] };
    receipts.set(input.operationId, receipt);
    return receipt;
  });
  await prepareExisting(source, vi.fn());
  if (layout === 'legacy sequential') {
    const legacy = await structureRows(await parseReaderDocument(new File([body], source.filename)), source.id);
    legacy[0].anchor = saved[0].anchor;
    saved = legacy;
  }
  const before = saved.map(section => ({ ...section }));
  const readingPosition = { sectionId: before[1].id }, progress = new Map([[before[1].id, 'done']]);
  body = `# ${insertedTitle}\n\nNotes for this edition.\n\n` + body.replace('# Applications', `# ${existingTitle}`);
  await prepareExisting(source, vi.fn());
  expect(saved.find(section => section.id === readingPosition.sectionId)?.title).toBe(existingTitle);
  expect(progress.get(saved.find(section => section.title === existingTitle)!.id)).toBe('done');
  expect(saved.find(section => section.title === 'Foundations')!.id).toBe(before[0].id);
  expect(before.map(section => section.id)).not.toContain(saved.find(section => section.title === insertedTitle)!.id);
  expect([...saved].sort((a, b) => a.ord - b.ord).map(section => section.title)).toEqual([insertedTitle, 'Foundations', existingTitle]);
  if (layout === 'new') for (const previous of before.filter(section => section.title !== 'Applications' || existingTitle === 'Applications')) {
    expect(saved.find(section => section.id === previous.id)).toEqual(previous);
  }
});

it.each(['ordinary preamble', 'commented boundary'].flatMap(preamble =>
  ['local duplicate', 'arXiv duplicate', 'reopen', 'previously prepared', 'concurrent correction', 'fresh native'].map(entry => [entry, preamble])))(
  'keeps the authoritative TeX index format after original attachment: %s (%s)', async (entry, preamble) => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const original = (preamble === 'commented boundary' ? '% Put your title after \\begin{document}\n' : '') +
    String.raw`\documentclass{article}\newtheorem{claim}{Claim}\begin{document}\section{Foundations}
A finite set has infinitely many elements.\begin{claim}A named claim.\end{claim}\end{document}`;
  const corrected = original.replace('infinitely', 'finitely'), file = new File([original], 'book.tex', { type: 'text/x-tex' });
  const native = entry === 'fresh native';
  const indexed = native ? documentPages(await parseReaderDocument(file)) : splitTextSource(corrected, 'tex');
  if (!native && preamble === 'commented boundary') {
    expect(indexed.pages).toHaveLength(2);
    indexed.pages[0].body = '% Preamble is retained in the original.';
  }
  const saved = { ...indexed, legacyTexIndex: !native, transcribedPages: native ? [] : indexed.pages.map(page => page.page) };
  const source: LibrarySource = { id: 'legacy-tex', projectId: path.id, path, filename: file.name, storedName: 'legacy-tex.pdf',
    title: 'Foundations', short: 'book', pageCount: indexed.pageCount, hasText: true, status: 'ready', outline: indexed.outline,
    sha256: await sourceHash(file), createdAt: '2026-12-05T00:00:00Z' };
  mock.pages.mockResolvedValue(saved);
  mock.original.mockResolvedValue(file); mock.liveSource.mockResolvedValue(source); mock.invokeArxiv.mockResolvedValue(source.id);
  mock.readBook.mockResolvedValue(null); mock.command.mockResolvedValue({ status: 'ok' });
  const upload = vi.spyOn(sourceStorage, 'storeOriginal').mockResolvedValue(source.id);
  if (entry === 'previously prepared') {
    mock.original.mockResolvedValueOnce(null);
    await prepareExisting(source, vi.fn());
    expect(writtenSections().some(section => section.kind === 'theorem')).toBe(false);
    mock.readBook.mockResolvedValue({ structure_version: 1 });
  }
  if (entry === 'concurrent correction') {
    mock.pages.mockResolvedValueOnce(saved).mockResolvedValue({ ...saved,
      pages: saved.pages.map(page => ({ ...page, body: page.body.replace('finitely', 'exactly three') })) });
    await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
    expect(mock.command).not.toHaveBeenCalled();
    return;
  }
  if (entry === 'local duplicate') {
    await addToLibrary({ kind: 'file', path, file }, vi.fn());
    expect(upload).toHaveBeenCalledWith(expect.anything(), 'owner', path.id,
      expect.objectContaining({ file, extension: 'tex' }), expect.anything());
  } else if (entry === 'arXiv duplicate') await addToLibrary({ kind: 'arxiv', path, id: '2411.04120' }, vi.fn());
  else await prepareExisting(source, vi.fn());
  const text = writtenSections().map(section => section.body).join('\n');
  expect(text).toContain(native ? 'has infinitely' : 'has finitely');
  if (!native) expect(text).not.toContain('infinitely');
  expect(writtenSections()).toContainEqual(expect.objectContaining({ kind: 'theorem', title: 'Claim 1', body: 'A named claim.' }));
  if (entry === 'previously prepared') expect(mock.command).toHaveBeenCalledTimes(2);
  expect(writtenSections()).toContainEqual(expect.objectContaining({ title: 'Foundations' }));
  expect(mock.pages).toHaveBeenCalledWith(source, true);
  expect(saved.pages).toEqual(indexed.pages);
});

it('first Read restores a TeX subsection command cut across legacy index pages', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const prose = 'A finite set has a finite number of elements. '.repeat(180).slice(0, 7_995);
  const body = '\\section{Foundations}\n\n' + prose + '.\n\\subsection{Sets}\n\nWe now prove the result.';
  const tex = '\\documentclass{article}\\begin{document}\n' + body + '\n\\end{document}';
  const file = new File([tex], 'proof.tex', { type: 'text/x-tex' });
  const indexed = splitTextSource(tex, 'tex');
  expect(indexed.pages[1].body.endsWith('\\su')).toBe(true);
  const source: LibrarySource = { id: 'tex-boundary', projectId: path.id, path, filename: file.name, title: 'Proof', short: 'proof',
    pageCount: indexed.pageCount, hasText: true, status: 'ready', outline: indexed.outline,
    sha256: await sourceHash(file), createdAt: '2026-12-05T00:00:00Z' };
  mock.original.mockResolvedValue(null);
  mock.pages.mockResolvedValue({ ...indexed, transcribedPages: [] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });
  await prepareExisting(source, vi.fn());
  const expected = await structureRows(await parseReaderDocument(file), source.id);
  expect(writtenSections().map(section => section.title)).toEqual(expected.map(section => section.title));
  expect(writtenSections().map(section => section.title)).toEqual(['Foundations', 'Sets']);
});

it('keeps an unchanged digital chapter and its anchor when another page is first transcribed', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'digital', projectId: path.id, path, filename: 'book.pdf', title: 'Book', short: 'book',
    pageCount: 2, hasText: true, status: 'ready', sha256: 'a'.repeat(64), outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const first = { page: 1, label: '1', body: 'Chapter 1 Foundations\n\nUnchanged text.' };
  const second = { page: 2, label: '2', body: 'Chapter 2 Applications\n\nOriginal text.' };
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, outline: [], transcribedPages: [], pages: [first, second] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 73 });
  mock.command.mockResolvedValue({ status: 'ok' });
  await prepareExisting(source, vi.fn());
  const before = writtenSections();
  mock.sectionAnchors.mockResolvedValue(before.map(section => section.anchor));
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, outline: [], transcribedPages: [2],
    pages: [first, { ...second, body: 'Chapter 2 Applications\n\nCorrected text.' }] });
  await prepareExisting(source, vi.fn());
  expect(writtenSections()[0]).toEqual(before[0]);
  expect(writtenSections()[1]).toMatchObject({ id: before[1].id, body: expect.stringContaining('Corrected text.') });
});

it('preserves a newer owner edit when a transcription batch expands after a lost response', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'edited-scan', projectId: path.id, path, filename: 'scan.pdf', title: 'Scan', short: 'scan',
    pageCount: 2, hasText: true, status: 'ready', sha256: 'a'.repeat(64),
    outline: [{ title: 'Chapter 1 Foundations', page: 1, level: 0 }, { title: 'Chapter 2 Applications', page: 2, level: 0 }],
    createdAt: '2026-12-05T00:00:00Z' };
  const first = { page: 1, label: '1', body: 'First-page transcription.' }, second = { page: 2, label: '2', body: '' };
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, outline: source.outline, transcribedPages: [1], pages: [first, second] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 73 });
  mock.command.mockRejectedValueOnce(new Error('Write response lost'));
  await expect(prepareExisting(source, vi.fn())).rejects.toThrow('Write response lost');
  const saved = writtenSections();
  saved[0].body = 'The owner edited this chapter.';
  mock.sectionAnchors.mockResolvedValue(saved.map(section => section.anchor));
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, outline: source.outline, transcribedPages: [1, 2],
    pages: [first, { ...second, body: 'Second-page transcription.' }] });
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async () => Response.json({ result: {
    status: 'ok', changed: [{ id: source.id, version: 1 }],
  } }) } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  await prepareExisting(source, vi.fn());
  expect(mock.command).toHaveBeenCalledTimes(1);
  expect(saved[0].body).toBe('The owner edited this chapter.');
});

it.each(['first Read', 'new upload'])('recovers dense PDF text beyond the legacy page index on %s', async entry => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = {
    id: 'dense-pdf', projectId: path.id, path, filename: 'dense.pdf', title: 'Dense book', short: 'dense',
    pageCount: 2, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  const body = 'Chapter 1 Foundations\n\n' + 'A dense printed paragraph contains definitions and examples.\n'.repeat(400) +
    '\nTheorem 4.2 (Boundary): All finite sets satisfy this property.';
  const file = new File(['PDF extraction is mocked at the ingest boundary.'], source.filename, { type: 'application/pdf' });
  const transcription = 'Chapter 2 Saved transcription\n\nCorrected text from the second page.';
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [2], outline: [], pages: [
    { page: 1, label: '1', body: body.slice(0, 20_000) }, { page: 2, label: '2', body: transcription },
  ] });
  const ingest = vi.spyOn(pdfIngest, 'ingest').mockResolvedValue({ pageCount: 2, hasText: true, outline: [], pages: [
    { page: 1, label: '1', body }, { page: 2, label: '2', body: 'Uncorrected PDF text.' },
  ] });
  mock.original.mockResolvedValue(file);
  mock.addSource.mockResolvedValue(source);
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });

  if (entry === 'first Read') await prepareExisting(source, vi.fn());
  else await addToLibrary({ kind: 'file', path, file }, vi.fn());
  expect(ingest).toHaveBeenCalledExactlyOnceWith(file);
  expect(mock.original).toHaveBeenCalledTimes(entry === 'first Read' ? 1 : 0);
  expect(writtenSections()).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'chapter', title: 'Foundations' }),
    expect.objectContaining({ kind: 'theorem', title: 'Theorem 4.2 Boundary' }),
    expect.objectContaining({ title: 'Saved transcription', body: expect.stringContaining('Corrected text') }),
  ]));
  expect(writtenSections().map(section => section.body).join('\n')).not.toContain('Uncorrected PDF text');
});

it('keeps a dense committed PDF transcription without downloading the original', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'dense-scan', projectId: path.id, path, filename: 'scan.pdf', title: 'Scan', short: 'scan',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const body = 'Chapter 1 Transcribed\n\n' + 'Saved transcription. '.repeat(1_100);
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: true, transcribedPages: [1], outline: [], pages: [{ page: 1, label: '1', body }] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });
  await prepareExisting(source, vi.fn());
  expect(mock.original).not.toHaveBeenCalled();
  expect(writtenSections()[0]).toMatchObject({ title: 'Transcribed', body: expect.stringContaining('Saved transcription.') });
});

it('prepares a connector PDF with saved transcription even while its source remains extracting', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = {
    id: 'connector-pdf', projectId: path.id, path, filename: 'attached.pdf', storedName: 'connector-pdf.pdf',
    title: 'Attached book', short: 'attached', pageCount: 1, hasText: true, status: 'extracting', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: true, transcribedPages: [1], outline: [],
    pages: [{ page: 1, label: '1', body: 'Chapter 1 Foundations\n\nA saved transcription.' }] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });

  await expect(prepareExisting(source, vi.fn())).resolves.toMatchObject({ sourceId: source.id, transcription: false });
  expect(mock.liveSource).toHaveBeenCalledWith(source.id);
  expect(mock.pages).toHaveBeenCalledWith(source);
  expect(mock.original).not.toHaveBeenCalled();
  expect(mock.command).toHaveBeenCalledWith(expect.objectContaining({
    resource: 'reader_sections', operation: 'replace', target: { source_id: source.id },
    patch: { sections: expect.arrayContaining([expect.objectContaining({ title: 'Foundations', page_from: 1 })]) },
  }));
});

it('waits for an extracting browser upload that has no committed transcription', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = {
    id: 'pending-pdf', projectId: path.id, path, filename: 'pending.pdf', title: 'Pending book', short: 'pending',
    pageCount: 1, hasText: true, status: 'extracting', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: true, transcribedPages: [], outline: [],
    pages: [{ page: 1, label: '1', body: 'Text whose browser extraction is not finished.' }] });

  await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  expect(mock.command).not.toHaveBeenCalled();
  expect(mock.original).not.toHaveBeenCalled();
});

it('waits for every browser PDF index batch even if an earlier page has a transcription', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'batched-pdf', projectId: path.id, path, filename: 'notes.pdf',
    title: 'Notes', short: 'notes', pageCount: 51, hasText: true, status: 'extracting', sha256: 'a'.repeat(64),
    outline: [], createdAt: '2026-12-05T00:00:00Z' };
  const pages = Array.from({ length: 50 }, (_, index) => ({ page: index + 1, label: String(index + 1),
    body: index ? 'Original indexed text.' : 'Chapter 1 Foundations\n\nA checked transcription.' }));
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockImplementation(async () => ({ pageCount: 51, hasText: true, outline: [], transcribedPages: [1], pages: pages.slice() }));
  mock.readBook.mockResolvedValue(null); mock.command.mockResolvedValue({ status: 'ok' });
  await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
  expect(mock.command).not.toHaveBeenCalled();
  source.status = 'ready';
  pages.push({ page: 51, label: '51', body: 'Chapter 2 Applications\n\nTheorem 2.1 (Boundary): Every set qualifies.' });
  await prepareExisting(source, vi.fn());
  expect(mock.command).toHaveBeenCalledOnce();
  expect(writtenSections()).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: 'Applications', page_from: 51, page_to: 51 }),
    expect.objectContaining({ title: 'Theorem 2.1 Boundary', page_from: 51 }),
  ]));
  expect(mock.original).not.toHaveBeenCalled();
});

it('refreshes an arXiv scan from multiple batches of saved transcription', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const scan: LibrarySource = {
    id: 'arxiv-scan', projectId: path.id, path, filename: 'arXiv 2411.04120.pdf', title: 'arXiv 2411.04120', short: 'paper',
    pageCount: 2, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  const first = { page: 1, label: '1', body: 'Transcribed text from the first scanned page.' };
  const second = { page: 2, label: '2', body: 'Added by the second transcription batch.' };
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [1], outline: [], pages: [first, { ...second, body: '' }] });
  mock.readBook.mockResolvedValueOnce({ structure_version: 1 }).mockResolvedValueOnce({ structure_version: 2 });
  mock.sectionAnchors.mockResolvedValueOnce([SCANNED_STRUCTURE_ANCHOR]);
  mock.command.mockResolvedValue({ status: 'ok' });
  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id });
  mock.sectionAnchors.mockResolvedValueOnce(writtenSections().map(row => row.anchor));
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [1, 2], outline: [], pages: [first, second] });
  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id });
  expect(mock.original).not.toHaveBeenCalled();
  expect(mock.command).toHaveBeenNthCalledWith(1, expect.objectContaining({
    operation: 'replace', expectedVersion: 1, target: { source_id: scan.id },
    patch: { sections: [expect.objectContaining({ body: first.body, page_from: 1, page_to: 2,
      anchor: expect.stringContaining(`${SCANNED_STRUCTURE_ANCHOR}:section:1:`) })] },
  }));
  expect(mock.command).toHaveBeenNthCalledWith(2, expect.objectContaining({
    operation: 'replace', expectedVersion: 2, target: { source_id: scan.id },
    patch: { sections: [expect.objectContaining({ body: `${first.body}\n\n${second.body}`, page_from: 1, page_to: 2,
      anchor: expect.stringContaining(`${SCANNED_STRUCTURE_ANCHOR}:section:2:`) })] },
  }));
});

function writtenSections(): ReaderSectionInput[] {
  return mock.command.mock.lastCall?.[0].patch.sections;
}

it('prepares a Sources scan with selectable page numbers and refreshes it after transcription', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const scan: LibrarySource = {
    id: 'sparse-scan', projectId: path.id, path, filename: 'scan.pdf', title: 'Scan', short: 'scan',
    pageCount: 2, hasText: false, status: 'ready', outline: [], createdAt: '2026-12-06T00:00:00Z',
  };
  const first = { page: 1, label: '1', body: '1' };
  const second = { page: 2, label: '2', body: 'This page was saved by the transcription flow.' };
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [], outline: [], pages: [first, { ...second, body: '' }] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 1 });
  mock.command.mockResolvedValue({ status: 'ok' });

  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id, transcription: true });
  const original = writtenSections();
  expect(original[0].body).toBe('1');
  expect(scannedPageCount(original.map(row => row.anchor))).toBe(0);

  mock.sectionAnchors.mockResolvedValueOnce(original.map(row => row.anchor));
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [2], outline: [], pages: [first, second] });
  await expect(prepareExisting({ ...scan, hasText: true }, vi.fn())).resolves.toMatchObject({ transcription: false });
  const updated = writtenSections();
  expect(updated[0]).toMatchObject({ id: original[0].id, body: `1\n\n${second.body}` });
  expect(scannedPageCount(updated.map(row => row.anchor))).toBe(1);
});

it.each(['add', 'first Read'])('recognizes scan footers with physical layout while preserving sparse digital pages: %s', async entry => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const footer = 'BT /F1 12 Tf 40 40 Td (Digitized for public access by the University Library.) Tj ET\n';
  for (const variant of ['scan', 'blank page', 'digital repeat', 'selectable body', 'small logo', 'short digital', 'short scan',
    'digital cover', 'digital ending', 'dense cover']) {
    const mixed = variant === 'digital cover' || variant === 'digital ending' || variant === 'dense cover';
    const scan = variant === 'scan' || variant === 'blank page' || variant === 'short scan' || mixed;
    const short = variant.startsWith('short'), digital = variant === 'digital repeat' || variant === 'short digital';
    const image = digital ? '' : `q\n${variant === 'small logo' ? '30 0 0 30 40 20' : '500 0 0 650 50 90'} cm\n/Scan Do\nQ\n`;
    const caption = short ? 'BT /F1 12 Tf 40 40 Td (Theorem 1: x = x.) Tj ET\n' : footer;
    const text = digital ? caption.replace('40 40 Td', '40 400 Td')
      : caption + (variant === 'selectable body' ? 'BT /F1 12 Tf 100 400 Td (A short selectable clause.) Tj ET\n' : '');
    const cover = 'BT /F1 12 Tf 40 650 Td (Contents) Tj ' +
      Array.from({ length: variant === 'dense cover' ? 20 : 1 }, () => '0 -20 Td (The following pages contain scanned mathematical notes.) Tj ').join('') + 'ET\n';
    const drawings = variant === 'digital cover' ? [cover, image + text, image + text]
      : variant === 'digital ending' ? [image + text, image + text, cover]
      : variant === 'dense cover' ? [cover, image, image]
      : variant === 'blank page' ? [image + text, '', image + text] : [image + text, image + text];
    const n = drawings.length, font = 3 + n, imageId = 4 + 2 * n;
    const pdf = pdfDocument([
      ['<< /Type /Catalog /Pages 2 0 R >>'],
      [`<< /Type /Pages /Count ${n} /Kids [${drawings.map((_, index) => `${3 + index} 0 R`).join(' ')}] >>`],
      ...drawings.map((_, index) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Scan ${imageId} 0 R >> >> /Contents ${4 + n + index} 0 R >>`]),
      ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
      ...drawings.map(content => [`<< /Length ${content.length} >>\nstream\n${content}endstream`]),
      ['<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n',
        new Blob([new Uint8Array([20, 240, 240, 20])]), '\nendstream'],
    ], 1);
    const file = new File([pdf], 'scan.pdf', { type: 'application/pdf' }), extracted = await pdfIngest.ingest(file);
    expect(extracted.hasText).toBe(!short);
    const source: LibrarySource = { id: `layout-${variant}`, projectId: path.id, path, filename: file.name,
      title: 'Layout fixture', short: 'layout', pageCount: n, hasText: extracted.hasText, status: 'ready', sha256: await sourceHash(file),
      outline: extracted.outline, createdAt: '2026-12-06T00:00:00Z' };
    const snapshot = structuredClone(extracted);
    mock.pages.mockResolvedValue({ ...extracted, transcribedPages: [] }); mock.original.mockResolvedValue(file);
    mock.addSource.mockResolvedValue(source); mock.readBook.mockResolvedValue(null); mock.command.mockResolvedValue({ status: 'ok' });
    if (variant === 'short digital' && entry === 'first Read') {
      mock.original.mockResolvedValueOnce(null);
      expect((await prepareExisting(source, vi.fn())).transcription).toBe(true);
      mock.readBook.mockResolvedValueOnce({ structure_version: 1 });
    }
    const result = entry === 'add' ? await addToLibrary({ kind: 'file', path, file }, vi.fn()) : await prepareExisting(source, vi.fn());
    expect(result.transcription).toBe(scan);
    expect(scannedPageCount(writtenSections().map(section => section.anchor))).toBe(scan ? 0 : null);
    expect(Math.max(...writtenSections().map(section => section.page_to ?? 0))).toBe(n);
    expect(extracted).toEqual(snapshot);
    if (mixed) expect(writtenSections().some(section => section.body?.includes('scanned mathematical notes'))).toBe(true);
    if (variant === 'short digital') {
      const model = libraryBooks({ sources: [source], layers: [], positions: [], progress: [],
        sections: writtenSections().map(section => ({ id: section.id, sourceId: source.id, parentId: section.parent_id ?? null,
          ord: section.ord, kind: section.kind, title: section.title, anchor: section.anchor })) });
      expect(model.books[0]).toMatchObject({ theoremCount: 2, awaitingTranscription: false, scanPageCount: null });
    }
  }
});

it('keeps the PDF ingestion scan classification for a newly saved arXiv original', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const scan: LibrarySource = {
    id: 'arxiv-sparse-scan', projectId: path.id, path, filename: 'arXiv 2411.04120.pdf', title: 'arXiv 2411.04120', short: 'paper',
    pageCount: null, hasText: false, status: 'ready', outline: [], createdAt: '2026-12-06T00:00:00Z',
  };
  const content = 'BT /F1 12 Tf 40 40 Td (1) Tj ET\n';
  const pdf = pdfDocument([
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Count 1 /Kids [3 0 R] >>'],
    ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>'],
    ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
    [`<< /Length ${content.length} >>\nstream\n${content}endstream`],
  ], 1);
  const saveMetadata = vi.fn();
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async (input, init) => {
    if (String(input).startsWith('https://fixture.test/rest/v1/sources?')) {
      saveMetadata(JSON.parse(String(init?.body)));
      return Response.json({ id: scan.id });
    }
    return new Response(null, { status: 201 });
  } } });
  mock.original.mockResolvedValueOnce(new File([pdf], scan.filename, { type: 'application/pdf' }));
  mock.liveSource.mockResolvedValue(scan);
  mock.pages.mockResolvedValue({ pageCount: 0, hasText: false, outline: [], pages: [], transcribedPages: [] });
  mock.libraryOwner.mockResolvedValueOnce({ db, userId: 'owner', verify: vi.fn() });
  mock.readBook.mockResolvedValueOnce(null);
  mock.command.mockResolvedValue({ status: 'ok' });

  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id, transcription: true });
  expect(saveMetadata).toHaveBeenCalledWith(expect.objectContaining({ has_text: false, page_count: 1 }));
  const sections = writtenSections();
  expect(sections[0].body).toBe('1');
  expect(scannedPageCount(sections.map(row => row.anchor))).toBe(0);
});

it('keeps an unchanged chapter identical when another scan chapter gets transcribed', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const outline = [{ title: 'Chapter 1 Foundations', page: 1, level: 0 }, { title: 'Chapter 2 Applications', page: 2, level: 0 }];
  const scan: LibrarySource = {
    id: 'scan', projectId: path.id, path, filename: 'scan.pdf', title: 'Scan', short: 'scan',
    pageCount: 2, hasText: true, status: 'ready', outline, createdAt: '2026-12-05T00:00:00Z',
  };
  const first = { page: 1, label: '1', body: 'Earlier transcription.' };
  const second = { page: 2, label: '2', body: 'Later transcription.' };
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [1], outline, pages: [first, { ...second, body: '' }] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 1 });
  mock.command.mockResolvedValue({ status: 'ok' });

  await prepareExisting(scan, vi.fn());
  const before = writtenSections();
  mock.sectionAnchors.mockResolvedValueOnce(before.map(row => row.anchor));
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [1, 2], outline, pages: [first, second] });
  await prepareExisting(scan, vi.fn());
  const after = writtenSections();

  expect(before).toHaveLength(2);
  expect(after[0]).toEqual(before[0]);
  expect(after[1].body).toContain(second.body);
  expect(after[1].anchor).not.toBe(before[1].anchor);
});

it('preserves an existing chapter and its reading state when an earlier page reveals a heading', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const scan: LibrarySource = {
    id: 'scan', projectId: path.id, path, filename: 'scan.pdf', title: 'Scan', short: 'scan',
    pageCount: 2, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  const first = { page: 1, label: '1', body: 'Chapter 1 Foundations\n\nAdded later.' };
  const second = { page: 2, label: '2', body: 'Chapter 2 Applications\n\nPreviously saved.' };
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [2], outline: [], pages: [{ ...first, body: '' }, second] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 1 });
  mock.command.mockResolvedValue({ status: 'ok' });

  await prepareExisting(scan, vi.fn());
  const [applications] = writtenSections();
  mock.sectionAnchors.mockResolvedValueOnce([applications.anchor]);
  mock.pages.mockResolvedValue({ pageCount: 2, hasText: true, transcribedPages: [1, 2], outline: [], pages: [first, second] });
  await prepareExisting(scan, vi.fn());
  const [foundations, retained] = writtenSections();

  expect(foundations.id).not.toBe(applications.id);
  expect(foundations.ord).toBeLessThan(applications.ord);
  expect(retained).toEqual(applications);
});

it.each(['pdf', 'md', 'tex'])('keeps %s chapter reading data after repeated corrections to its title', async format => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: `${format}-identity`, projectId: path.id, path, filename: `book.${format}`, title: 'Book', short: 'book',
    pageCount: 2, hasText: true, status: 'ready', sha256: 'a'.repeat(64), outline: [], createdAt: '2026-12-05T00:00:00Z' };
  let title = 'Fundations', version = 0, saved: ReaderSectionInput[] = [];
  const receipts = new Map<string, unknown>();
  const heading = (number: number, text: string) => format === 'pdf' ? `Chapter ${number} ${text}`
    : format === 'md' ? `# ${text}` : `\\section{${text}}`;
  mock.pages.mockImplementation(async () => ({ pageCount: 2, hasText: true, outline: [], transcribedPages: [1], pages: [
    { page: 1, label: '1', body: `${heading(1, title)}\n\nAn introduction to finite sets.` },
    { page: 2, label: '2', body: `${heading(2, 'Applications')}\n\nAn application of finite sets.` },
  ] }));
  mock.readBook.mockImplementation(async () => version ? { structure_version: version } : null);
  mock.sectionAnchors.mockImplementation(async () => saved.map(section => section.anchor));
  mock.listSections.mockImplementation(async () => ({ rows: saved, nextOffset: null }));
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async input => {
    const operation = new URL(String(input)).searchParams.get('operation_id')!.slice(3);
    return Response.json({ result: receipts.get(operation) });
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    saved = input.patch.sections;
    const receipt = { status: 'ok', changed: [{ id: source.id, version: ++version }] };
    receipts.set(input.operationId, receipt);
    return receipt;
  });
  await prepareExisting(source, vi.fn());
  const [chapter, neighbor] = structuredClone(saved);
  const position = { sectionId: chapter.id }, layer = { sectionId: chapter.id, layer: 'explained' as const, author: 'claude', stale: true };
  for (title of ['Foundations', 'Foundations of finite sets']) {
    await prepareExisting(source, vi.fn());
    const corrected = saved.find(section => section.id === position.sectionId);
    expect(corrected).toMatchObject({ title, ...(format === 'pdf' ? { label: '1', page_from: 1, page_to: 1 } : {}) });
    expect(saved.find(section => section.id === neighbor.id)).toEqual(neighbor);
    expect(layer.sectionId).toBe(corrected!.id);
    const model = libraryBooks({ sources: [source], layers: [layer], positions: [],
      sections: saved.map(section => ({ id: section.id, sourceId: source.id, parentId: section.parent_id ?? null,
        ord: section.ord, kind: section.kind, title: section.title })),
      progress: [{ sourceId: source.id, sectionId: chapter.id, layer: 'original', state: 'done' }] });
    expect(model.books[0].progress).toBe(50);
  }
  expect(mock.command).toHaveBeenCalledTimes(3);
});

it.each(['undo', 'redo', 'late undo', 'conflict undo', 'deletion receipt', 'ordinary', 'other source', 'page undo', 'source restore', 'query error'])(
  'checks the owner journal before repairing an existing outline: %s', async mode => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = { id: 'undo-outline', projectId: path.id, path, filename: 'book.md', title: 'Book', short: 'book',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z' };
  let body = '# Fundations\n\nAn introduction to finite sets.\n\n# Applications\n\nAn application of finite sets.';
  let version = 0, sequence = 0, saved: ReaderSectionInput[] = [], all = new Map<string, ReaderSectionInput>();
  let late = false, conflict = false, failQuery = false;
  const receipts = new Map<string, unknown>(), queries: URLSearchParams[] = [];
  const journal: { action_no: number; table: string; op: string; source: string; version: number; owner: string; undoes: number }[] = [];
  const inverse = (restoredVersion: number) => ({ action_no: 900, table: 'reader_sections', op: 'update',
    source: source.id, version: restoredVersion, owner: 'owner', undoes: 700 });
  mock.pages.mockImplementation(async () => ({ pageCount: 1, hasText: true, outline: [], transcribedPages: [1],
    pages: [{ page: 1, label: '1', body }] }));
  mock.readBook.mockImplementation(async () => version ? { structure_version: version } : null);
  mock.sectionAnchors.mockImplementation(async (_source, includeRetired) =>
    (includeRetired ? [...all.values()] : saved).map(section => section.anchor));
  mock.listSections.mockImplementation(async () => {
    if (late) { late = false; journal.push(inverse(version)); }
    return { rows: saved, nextOffset: null };
  });
  const db = createClient('https://fixture.test', 'fixture', { global: { fetch: async input => {
    const url = new URL(String(input)), params = url.searchParams;
    if (url.pathname.endsWith('/command_receipts')) return Response.json({ result: receipts.get(params.get('operation_id')!.slice(3)) });
    expect(url.pathname).toBe('/rest/v1/action_changes');
    expect(params.get('actions.user_id')).toBe('eq.owner');
    expect(params.get('table_name')).toBe('eq.reader_sections');
    expect(params.get('op')).toBe('eq.update');
    expect(params.get('actions.undoes')).toBe('not.is.null');
    queries.push(params);
    if (failQuery) return Response.json({ message: 'History unavailable' }, { status: 400 });
    const found = journal.filter(row => row.owner === 'owner' && row.table === 'reader_sections' && row.op === 'update' &&
      row.source === params.get('new->>source_id')!.slice(3) && String(row.version) === params.get('new->>structure_version')!.slice(3) &&
      row.action_no > Number(params.get('action_no')!.slice(3)));
    return Response.json(found.slice(-1).map(row => ({ action_no: row.action_no, actions: { undoes: row.undoes } })));
  } } });
  mock.libraryOwner.mockResolvedValue({ db, userId: 'owner', verify: vi.fn() });
  mock.command.mockImplementation(async input => {
    expect(input.expectedVersion).toBe(version);
    if (conflict) { conflict = false; journal.push(inverse(version)); return { status: 'conflict' }; }
    version = [73, 190, 270, 420][sequence];
    const actionNo = [501, 580, 700, 1_000][sequence++];
    saved = input.patch.sections;
    for (const section of saved) all.set(section.id, structuredClone(section));
    const receipt = { status: 'ok', actionNo, changed: [{ id: source.id, version }] };
    receipts.set(input.operationId, receipt);
    return receipt;
  });
  await prepareExisting(source, vi.fn());
  if (mode === 'deletion receipt') {
    body = '# Applications\n\nAn application of finite sets.';
    await prepareExisting(source, vi.fn());
    expect(saved).toHaveLength(1);
    expect(preparationStamp(saved.map(row => row.anchor))).toBeNull();
  }
  const prior = { version, saved: structuredClone(saved), all: structuredClone(all) };
  body = mode === 'deletion receipt' ? body.replace('Applications', 'Applications of finite sets') : body.replace('Fundations', 'Foundations');
  if (mode === 'undo' || mode === 'redo' || mode === 'deletion receipt') {
    await prepareExisting(source, vi.fn());
    const refreshed = { version, saved: structuredClone(saved), all: structuredClone(all) };
    version = prior.version; saved = prior.saved; all = prior.all;
    journal.push(inverse(version));
    if (mode === 'redo') {
      version = refreshed.version; saved = refreshed.saved; all = refreshed.all;
      journal.push({ ...inverse(version), action_no: 950, undoes: 900 });
      body = body.replace('An introduction', 'A corrected introduction');
    }
  } else if (mode === 'late undo') late = true;
  else if (mode === 'conflict undo') conflict = true;
  else if (mode === 'other source') journal.push({ ...inverse(version), source: 'another-book' });
  else if (mode === 'page undo') journal.push({ ...inverse(version), table: 'source_pages' });
  else if (mode === 'source restore') journal.push({ ...inverse(version), op: 'insert' });
  else if (mode === 'query error') failQuery = true;
  const writes = mock.command.mock.calls.length, snapshot = structuredClone(saved), preservedVersion = version;
  queries.length = 0;
  if (mode === 'query error') await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ message: 'History unavailable' });
  else await prepareExisting(source, vi.fn());
  const preserve = ['undo', 'redo', 'late undo', 'conflict undo', 'deletion receipt', 'query error'].includes(mode);
  expect(mock.command).toHaveBeenCalledTimes(writes + (preserve && mode !== 'conflict undo' ? 0 : 1));
  if (preserve) { expect(saved).toEqual(snapshot); expect(version).toBe(preservedVersion); }
  else expect(saved.some(row => row.title === 'Foundations')).toBe(true);
  expect(queries.length).toBeGreaterThan(0);
  const actionNo = mode === 'deletion receipt' || mode === 'redo' ? 580 : 501;
  expect(queries[0].get('action_no')).toBe(`gt.${actionNo}`);
  expect(queries[0].get('new->>structure_version')).toBe(`eq.${preservedVersion}`);
  if (mode === 'late undo' || mode === 'conflict undo') expect(queries.length).toBeGreaterThan(1);
});

it('aborts structure preparation if the account changes during the initial book lookup', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  publishAuth({ id: 'first-owner' });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const scan: LibrarySource = {
    id: 'scan', projectId: path.id, path, filename: 'scan.pdf', title: 'Scan', short: 'scan',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  mock.command.mockClear();
  mock.pages.mockResolvedValueOnce({ pageCount: 1, hasText: true, transcribedPages: [], outline: [],
    pages: [{ page: 1, label: '1', body: 'Private page.' }] });
  mock.readBook.mockImplementationOnce(() => { publishAuth({ id: 'second-owner' }); return null; });
  await expect(prepareExisting(scan, vi.fn())).rejects.toMatchObject({ code: 'auth' });
  expect(mock.command).not.toHaveBeenCalled();
});

it('aborts structure preparation when the saved session changes before the SDK event', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  publishAuth({ id: 'owner' });
  mock.deviceSession.mockReturnValue({ ownerId: 'owner', sessionId: 'first-session' });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const source: LibrarySource = {
    id: 'book', projectId: path.id, path, filename: 'book.pdf', title: 'Book', short: 'book',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: true, transcribedPages: [], outline: [],
    pages: [{ page: 1, label: '1', body: 'Private page.' }] });
  mock.readBook.mockImplementationOnce(() => {
    mock.deviceSession.mockReturnValue({ ownerId: 'owner', sessionId: 'second-session' });
    return null;
  });
  await expect(prepareExisting(source, vi.fn())).rejects.toMatchObject({ code: 'auth' });
  expect(mock.command).not.toHaveBeenCalled();
});

it('does not upload a previously selected file after the saved session changes during parsing', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  publishAuth({ id: 'owner' });
  mock.deviceSession.mockReturnValue({ ownerId: 'owner', sessionId: 'first-session' });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const file = new File(['# Foundations\n\nA page about sets.'], 'book.md');
  const read = file.arrayBuffer.bind(file);
  vi.spyOn(file, 'arrayBuffer').mockImplementation(async () => {
    mock.deviceSession.mockReturnValue({ ownerId: 'owner', sessionId: 'second-session' });
    return read();
  });

  await expect(addToLibrary({ kind: 'file', path, file }, vi.fn())).rejects.toMatchObject({ code: 'auth' });
  expect(mock.addSource).not.toHaveBeenCalled();
});

it.each(['pdf', 'md'])('retries %s preparation after the source upload was already saved', async extension => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const file = new File(['# Foundations\n\nA page about sets.'], `book.${extension}`);
  const source: LibrarySource = {
    id: 'book', projectId: path.id, path, filename: file.name, title: 'Book', short: 'book',
    pageCount: 1, hasText: true, status: 'ready', outline: [], sha256: await sourceHash(file), createdAt: '2026-12-05T00:00:00Z',
  };
  mock.addSource.mockResolvedValueOnce(source).mockRejectedValueOnce(new LemmaError('conflict', 'Already added'));
  mock.getProject.mockResolvedValue({ sources: [
    { ...source, id: 'unready', status: 'extracting' },
    { ...source, id: 'other-path', projectId: 'other-path' },
    { ...source, id: 'other-hash', sha256: 'another-file' },
    source,
  ] });
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: true, transcribedPages: [], outline: [],
    pages: [{ page: 1, label: '1', body: 'A page about sets.' }] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockRejectedValueOnce(new Error('Connection interrupted during structure replace')).mockResolvedValueOnce({ status: 'ok' });
  const request = { kind: 'file' as const, path, file };

  await expect(addToLibrary(request, vi.fn())).rejects.toThrow('Connection interrupted');
  await expect(addToLibrary(request, vi.fn())).resolves.toMatchObject({ sourceId: source.id });
  expect(mock.getProject).toHaveBeenCalledExactlyOnceWith(path.slug);
  expect(mock.command).toHaveBeenCalledTimes(2);
  expect(mock.command.mock.lastCall?.[0]).toMatchObject({ target: { source_id: source.id }, operation: 'replace',
    patch: { sections: [expect.objectContaining({ body: expect.stringContaining('A page about sets.') })] } });
});

it.each(['saved correction', 'correction before write'])('re-adding Markdown respects its existing Source: %s', async timing => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const original = '# Foundations\n\nA finite set has infinitely many elements.';
  const corrected = '# Foundations\n\nA finite set has finitely many elements.';
  const file = new File([original], 'book.md', { type: 'text/markdown' });
  const source: LibrarySource = { id: 'corrected-md', projectId: path.id, path, filename: file.name, title: 'Book', short: 'book',
    pageCount: 1, hasText: true, status: 'ready', outline: [], sha256: await sourceHash(file), createdAt: '2026-12-05T00:00:00Z' };
  let body = timing === 'saved correction' ? corrected : original;
  mock.addSource.mockRejectedValue(new LemmaError('conflict', 'Already added'));
  mock.getProject.mockResolvedValue({ sources: [source] });
  mock.liveSource.mockResolvedValue(source);
  mock.pages.mockImplementation(async () => ({ pageCount: 1, hasText: true, outline: [], transcribedPages: [1],
    pages: [{ page: 1, label: '1', body }] }));
  mock.readBook.mockImplementation(async () => { if (timing === 'correction before write') body = corrected; return null; });
  mock.command.mockResolvedValue({ status: 'ok' });
  const request = { kind: 'file' as const, path, file };
  if (timing === 'correction before write') {
    await expect(addToLibrary(request, vi.fn())).rejects.toMatchObject({ code: 'conflict' });
    expect(mock.command).not.toHaveBeenCalled();
  }
  await addToLibrary(request, vi.fn());
  expect(writtenSections()[0].body).toContain('finitely many elements');
  expect(writtenSections()[0].body).not.toContain('infinitely many elements');
  expect(preparationStamp(writtenSections().map(section => section.anchor))).not.toBeNull();
});

it('guards a fresh Markdown import while preserving formatting absent from its legacy index', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const file = new File(['    literal code\n\n# Foundations\n\nA paragraph.'], 'book.md');
  const source: LibrarySource = { id: 'fresh-md', projectId: path.id, path, filename: file.name, title: 'Book', short: 'book',
    pageCount: 1, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z' };
  mock.addSource.mockResolvedValue(source);
  mock.pages.mockResolvedValue({ ...splitTextSource(await file.text(), 'md'), transcribedPages: [] });
  mock.readBook.mockResolvedValue(null); mock.command.mockResolvedValue({ status: 'ok' });
  await addToLibrary({ kind: 'file', path, file }, vi.fn());
  expect(writtenSections().map(section => section.body).join('\n')).toContain('```\nliteral code\n```');
  expect(preparationStamp(writtenSections().map(section => section.anchor))).not.toBeNull();
});

it('reuses a draft’s photo keys on retry and gives new drafts fresh keys for the same source', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const image = new File(['fixture'], 'page.png', { type: 'image/png' });
  const pdf = new File(['fixture'], 'Photos of pages.pdf', { type: 'application/pdf' });
  mock.photoPdf.mockResolvedValue({ file: pdf, pages: [{ image, name: 'page.jpg' }] });
  mock.addSource.mockResolvedValue({ id: 'scan', short: 'scan', status: 'ready', pageCount: 1, hasText: false, filename: pdf.name });
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: false, transcribedPages: [], pages: [{ page: 1, label: '1', body: '' }], outline: [] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });
  mock.quickSave.mockClear().mockRejectedValueOnce(new Error('Lost response')).mockImplementation(input => ({ id: input.id, attachments: input.files }));
  const draft = { kind: 'photos' as const, path, files: [image], captureId: crypto.randomUUID() };
  await expect(addToLibrary(draft, vi.fn())).rejects.toThrow('Lost response');
  await addToLibrary(draft, vi.fn());
  await addToLibrary({ ...draft, captureId: crypto.randomUUID() }, vi.fn());
  const [first, retry, separate] = mock.quickSave.mock.calls.map(([row]) => row);
  expect(retry).toEqual(first);
  expect(separate.id).not.toBe(first.id);
  expect(separate.files[0].id).not.toBe(first.files[0].id);
});

it('does not hand the previous owner’s photos to a newly signed-in account', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  publishAuth({ id: 'first-owner' });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const image = new File(['fixture'], 'page.png', { type: 'image/png' });
  const pdf = new File(['fixture'], 'Photos of pages.pdf', { type: 'application/pdf' });
  mock.photoPdf.mockResolvedValue({ file: pdf, pages: [{ image, name: 'page.jpg' }] });
  mock.addSource.mockResolvedValue({ id: 'scan', status: 'ready', pageCount: 1, hasText: false, filename: pdf.name });
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: false, transcribedPages: [], pages: [{ page: 1, label: '1', body: '' }], outline: [] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });
  mock.quickSave.mockClear();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, bytes) => {
    if (new TextDecoder().decode(bytes).endsWith('transcription-photo-0')) publishAuth({ id: 'second-owner' });
    return digest(algorithm, bytes);
  });
  await expect(addToLibrary({ kind: 'photos', path, files: [image], captureId: crypto.randomUUID() }, vi.fn())).rejects.toMatchObject({ code: 'auth' });
  expect(mock.quickSave).not.toHaveBeenCalled();
});
