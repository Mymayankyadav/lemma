import { afterEach, expect, it, vi } from 'vitest';
import { documentLink, downloadLinkedDocument } from '../../../src/features/reader/library/documentLink';
import { uploadProblem } from '../../../src/features/reader/library/model';

afterEach(() => vi.unstubAllGlobals());

it('routes arXiv IDs and links to the existing arXiv import and rejects unsafe links', () => {
  expect(documentLink(' arXiv:math/0301234v2 ')).toEqual({ kind: 'arxiv', id: 'arXiv:math/0301234v2' });
  expect(documentLink('https://arxiv.org/pdf/2411.04120')).toEqual({ kind: 'arxiv', id: 'https://arxiv.org/pdf/2411.04120' });
  expect(documentLink('https://arxiv.org/invalid')).toBeNull();
  expect(documentLink('javascript:alert(1)')).toBeNull();
  expect(documentLink('https://name:password@example.invalid/notes.md')).toBeNull();
});

it('downloads a public document without forwarding credentials or the app referrer', async () => {
  const url = 'https://example.invalid/Reading%20notes.md';
  const fetch = vi.fn().mockResolvedValue(new Response('# Reading notes', { headers: { 'content-type': 'text/markdown; charset=utf-8' } }));
  vi.stubGlobal('fetch', fetch);
  const file = await downloadLinkedDocument(url);
  expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer', signal: expect.any(AbortSignal) }));
  expect(file.name).toBe('Reading notes.md');
  expect(file.type).toBe('text/markdown');
  expect(await file.text()).toBe('# Reading notes');
});

it.each([
  ['attachment; filename="Course notes.pdf"', 'Course notes.pdf'],
  ["attachment; filename=notes.pdf; filename*=UTF-8''Caf%C3%A9%20notes.pdf", 'Café notes.pdf'],
])('keeps an exposed attachment filename for extensionless download links (%s)', async (disposition, name) => {
  const fetch = vi.fn().mockResolvedValue(new Response('%PDF-1.7', { headers: {
    'content-type': 'application/octet-stream', 'content-disposition': disposition,
  }}));
  vi.stubGlobal('fetch', fetch);
  const file = await downloadLinkedDocument('https://example.invalid/download?id=42');
  expect(file.name).toBe(name);
  expect(uploadProblem(file)).toBeNull();
});

it('reports oversized documents, web pages and blocked hosts without returning importable bytes', async () => {
  const url = 'https://example.invalid/notes';
  const fetch = vi.fn().mockResolvedValueOnce(new Response('too large', { headers: { 'content-length': String(51 * 1024 * 1024) } }))
    .mockResolvedValueOnce(new Response('<h1>Page</h1>', { headers: { 'content-type': 'text/html' } })).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', fetch);
  await expect(downloadLinkedDocument(url)).rejects.toThrow('Choose a file no larger than 50 MB.');
  await expect(downloadLinkedDocument(url)).rejects.toThrow('This link opens a web page.');
  await expect(downloadLinkedDocument(url)).rejects.toThrow('Could not download this link.');
});
