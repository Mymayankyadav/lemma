// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import type { ReaderSectionInput } from '../../../src/data/reader';
import { addToLibrary, prepareExisting } from '../../../src/features/reader/library/data';
import { SCANNED_STRUCTURE_ANCHOR, type LibrarySource } from '../../../src/features/reader/library/model';

const mock = vi.hoisted(() => ({ pages: vi.fn(), original: vi.fn(), readBook: vi.fn(), sectionAnchors: vi.fn(), command: vi.fn(),
  addSource: vi.fn(), photoPdf: vi.fn(), quickSave: vi.fn() }));
vi.mock('../../../src/data', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data')>(), getApi: () => ({ addSource: mock.addSource }),
}));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }));
vi.mock('../../../src/data/reader', () => ({ reader: { readBook: mock.readBook, command: mock.command } }));
vi.mock('../../../src/features/reader/library/live', () => ({
  existingPages: mock.pages, originalFile: mock.original, sourceSectionAnchors: mock.sectionAnchors,
}));
vi.mock('../../../src/features/reader/library/photoPdf', () => ({ photoPdf: mock.photoPdf }));
vi.mock('../../../src/data/quick-captures', () => ({ getQuickCaptureApi: () => ({ save: mock.quickSave }) }));

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); publishAuth(null); });

it('refreshes an arXiv scan from multiple batches of saved transcription', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const scan: LibrarySource = {
    id: 'arxiv-scan', projectId: path.id, path, filename: 'arXiv 2411.04120.pdf', title: 'arXiv 2411.04120', short: 'paper',
    pageCount: 2, hasText: true, status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z',
  };
  const first = { page: 1, label: '1', body: 'Transcribed text from the first scanned page.' };
  const second = { page: 2, label: '2', body: 'Added by the second transcription batch.' };
  mock.pages.mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedPages: [1], outline: [], pages: [first, { ...second, body: '' }] })
    .mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedPages: [1, 2], outline: [], pages: [first, second] });
  mock.readBook.mockResolvedValueOnce({ structure_version: 1 }).mockResolvedValueOnce({ structure_version: 2 });
  mock.sectionAnchors.mockResolvedValueOnce([SCANNED_STRUCTURE_ANCHOR]);
  mock.command.mockResolvedValue({ status: 'ok' });
  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id });
  mock.sectionAnchors.mockResolvedValueOnce(writtenSections().map(row => row.anchor));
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
  mock.pages.mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedPages: [1], outline, pages: [first, { ...second, body: '' }] })
    .mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedPages: [1, 2], outline, pages: [first, second] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 1 });
  mock.command.mockResolvedValue({ status: 'ok' });

  await prepareExisting(scan, vi.fn());
  const before = writtenSections();
  mock.sectionAnchors.mockResolvedValueOnce(before.map(row => row.anchor));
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
  mock.pages.mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedPages: [2], outline: [], pages: [{ ...first, body: '' }, second] })
    .mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedPages: [1, 2], outline: [], pages: [first, second] });
  mock.readBook.mockResolvedValueOnce(null).mockResolvedValueOnce({ structure_version: 1 });
  mock.command.mockResolvedValue({ status: 'ok' });

  await prepareExisting(scan, vi.fn());
  const [applications] = writtenSections();
  mock.sectionAnchors.mockResolvedValueOnce([applications.anchor]);
  await prepareExisting(scan, vi.fn());
  const [foundations, retained] = writtenSections();

  expect(foundations.id).not.toBe(applications.id);
  expect(foundations.ord).toBeLessThan(applications.ord);
  expect(retained).toEqual(applications);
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
