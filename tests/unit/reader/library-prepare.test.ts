// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { addToLibrary, prepareExisting } from '../../../src/features/reader/library/data';
import { SCANNED_STRUCTURE_ANCHOR, type LibrarySource } from '../../../src/features/reader/library/model';

const mock = vi.hoisted(() => ({ pages: vi.fn(), original: vi.fn(), readBook: vi.fn(), listSections: vi.fn(), command: vi.fn(),
  addSource: vi.fn(), photoPdf: vi.fn(), quickSave: vi.fn() }));
vi.mock('../../../src/data', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data')>(), getApi: () => ({ addSource: mock.addSource }),
}));
vi.mock('../../../src/data/mode', () => ({ getMode: () => 'live' }));
vi.mock('../../../src/data/reader', () => ({ reader: { readBook: mock.readBook, listSections: mock.listSections, command: mock.command } }));
vi.mock('../../../src/features/reader/library/live', () => ({ existingPages: mock.pages, originalFile: mock.original }));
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
  mock.pages.mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedCount: 1, outline: [], pages: [first, { ...second, body: '' }] })
    .mockResolvedValueOnce({ pageCount: 2, hasText: true, transcribedCount: 2, outline: [], pages: [first, second] });
  mock.readBook.mockResolvedValueOnce({ structure_version: 1 }).mockResolvedValueOnce({ structure_version: 2 });
  mock.listSections.mockResolvedValueOnce({ rows: [{ anchor: SCANNED_STRUCTURE_ANCHOR }] })
    .mockResolvedValueOnce({ rows: [{ anchor: `${SCANNED_STRUCTURE_ANCHOR}:1` }] });
  mock.command.mockResolvedValue({ status: 'ok' });
  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id });
  await expect(prepareExisting(scan, vi.fn())).resolves.toMatchObject({ sourceId: scan.id });
  expect(mock.original).not.toHaveBeenCalled();
  expect(mock.command).toHaveBeenNthCalledWith(1, expect.objectContaining({
    operation: 'replace', expectedVersion: 1, target: { source_id: scan.id },
    patch: { sections: [expect.objectContaining({ body: first.body, page_from: 1, page_to: 2,
      anchor: `${SCANNED_STRUCTURE_ANCHOR}:1` })] },
  }));
  expect(mock.command).toHaveBeenNthCalledWith(2, expect.objectContaining({
    operation: 'replace', expectedVersion: 2, target: { source_id: scan.id },
    patch: { sections: [expect.objectContaining({ body: `${first.body}\n\n${second.body}`, page_from: 1, page_to: 2,
      anchor: `${SCANNED_STRUCTURE_ANCHOR}:2` })] },
  }));
});

it('does not hand the previous owner’s photos to a newly signed-in account', async () => {
  vi.stubGlobal('navigator', { onLine: true });
  publishAuth({ id: 'first-owner' });
  const path = { id: 'logic', slug: 'logic', title: 'Logic' };
  const image = new File(['fixture'], 'page.png', { type: 'image/png' });
  const pdf = new File(['fixture'], 'Photos of pages.pdf', { type: 'application/pdf' });
  mock.photoPdf.mockResolvedValue({ file: pdf, pages: [{ image, name: 'page.jpg' }] });
  mock.addSource.mockResolvedValue({ id: 'scan', status: 'ready', pageCount: 1, hasText: false, filename: pdf.name });
  mock.pages.mockResolvedValue({ pageCount: 1, hasText: false, pages: [{ page: 1, label: '1', body: '' }], outline: [] });
  mock.readBook.mockResolvedValue(null);
  mock.command.mockResolvedValue({ status: 'ok' });
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, bytes) => {
    if (new TextDecoder().decode(bytes).endsWith('transcription-photo-0')) publishAuth({ id: 'second-owner' });
    return digest(algorithm, bytes);
  });
  await expect(addToLibrary({ kind: 'photos', path, files: [image] }, vi.fn())).rejects.toMatchObject({ code: 'auth' });
  expect(mock.quickSave).not.toHaveBeenCalled();
});
