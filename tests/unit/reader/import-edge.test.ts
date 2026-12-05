// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { arxivId, downloadArxiv, MAX_ARXIV_BYTES } from '../../../supabase/functions/reader-import/arxiv';
import { readerImport } from '../../../supabase/functions/reader-import/handler';
import { reserveImport, type ImportReceipts } from '../../../supabase/functions/reader-import/rate';

const userId = '11111111-1111-4111-8111-111111111111';
const pathId = '22222222-2222-4222-8222-222222222222';
const sourceId = '33333333-3333-4333-8333-333333333333';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256' })}.${encode({ role: 'authenticated', sub: userId })}.test`;
const paper = String.raw`\documentclass{article}\begin{document}\section{Proof} Text.\end{document}`;

function fixture() {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => new Response(paper));
  const verifyUser = vi.fn(async (value: string) => value === token ? { id: userId } : null);
  const pathExists = vi.fn(async () => true);
  const reserve = vi.fn(async () => true);
  const save = vi.fn(async () => sourceId);
  const serve = readerImport({ fetch, verifyUser, pathExists, reserve, save });
  const request = (body: unknown, bearer: string | null = token) => serve(new Request('https://fixture.test/reader-import', {
    method: 'POST', headers: bearer ? { Authorization: `Bearer ${bearer}` } : {}, body: JSON.stringify(body),
  }));
  return { fetch, verifyUser, pathExists, reserve, save, request };
}

describe('reader-import', () => {
  it('requires a verified app session before resolving a Path or fetching', async () => {
    const f = fixture();
    expect((await f.request({ arxiv: '2411.04120', pathId }, null)).status).toBe(401);
    expect((await f.request({ arxiv: '2411.04120', pathId }, 'signed-looking.but.fake')).status).toBe(401);
    expect(f.verifyUser).toHaveBeenCalledOnce();
    expect(f.pathExists).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('accepts modern, legacy and versioned IDs and uses the authenticated owner when saving', async () => {
    expect(arxivId('arXiv:math/0306450v2')).toBe('math/0306450v2');
    expect(arxivId('https://arxiv.org/pdf/2411.04120v2.pdf?x=1#p')).toBe('2411.04120v2');
    const f = fixture();
    const response = await f.request({ arxiv: 'https://arxiv.org/abs/2411.04120', pathId, userId: 'alien' });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ sourceId });
    expect(String(f.fetch.mock.calls[0][0])).toBe('https://arxiv.org/e-print/2411.04120');
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'tex', id: '2411.04120' }));
  });

  it('rejects other hosts, ports, credentials and off-host redirects before fetching the target', async () => {
    const f = fixture();
    for (const arxiv of ['https://arxiv.org.example.test/abs/2411.04120', 'http://arxiv.org/abs/2411.04120',
      'https://arxiv.org:8080/abs/2411.04120', 'https://alice@arxiv.org/abs/2411.04120']) {
      expect((await f.request({ arxiv, pathId })).status).toBe(400);
    }
    expect(f.fetch).not.toHaveBeenCalled();
    f.fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://other.test/source' } }));
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(502);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    expect(f.save).not.toHaveBeenCalled();
  });

  it('falls back to PDF when source is unavailable', async () => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response('', { status: 404 })).mockResolvedValueOnce(new Response('%PDF-1.7 synthetic fixture'));
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(201);
    expect(f.fetch.mock.calls.map(([url]) => String(url))).toEqual(['https://arxiv.org/e-print/2411.04120', 'https://arxiv.org/pdf/2411.04120']);
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'pdf', mime: 'application/pdf' }));
  });

  it('retains a compressed single-file TeX download', async () => {
    const bytes = new Uint8Array(gzipSync(paper));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes));
    const file = await downloadArxiv('2411.04120', fetch);
    expect(file.extension).toBe('tex.gz');
    expect(file.bytes).toEqual(bytes);
  });

  it('enforces the announced and streamed size, including bodies without Content-Length', async () => {
    const f = fixture();
    const cancelled = vi.fn();
    f.fetch.mockResolvedValueOnce(new Response(new ReadableStream({ cancel: cancelled }), {
      headers: { 'Content-Length': String(MAX_ARXIV_BYTES + 1) },
    }));
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(413);
    expect(cancelled).toHaveBeenCalled();
    f.fetch.mockResolvedValueOnce(new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(6));
      controller.enqueue(new Uint8Array(5));
    } })));
    await expect(downloadArxiv('2411.04120', f.fetch, 10)).rejects.toMatchObject({ status: 413 });
    expect(f.save).not.toHaveBeenCalled();
  });

  it('stops before external I/O for an unavailable Path or an exhausted quota', async () => {
    const f = fixture();
    f.pathExists.mockResolvedValueOnce(false);
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(404);
    expect(f.reserve).not.toHaveBeenCalled();
    f.reserve.mockResolvedValueOnce(false);
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(429);
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

it('allows 20 rolling-hour slots per owner even for simultaneous imports across workers', async () => {
  let now = Date.parse('2026-12-05T12:00:00Z');
  const receipts: { userId: string; slot: number; operationId: string; createdAt: string }[] = [];
  const store: ImportReceipts = {
    async usedSlots(user, cutoff) { return new Set(receipts.filter(row => row.userId === user && row.createdAt > cutoff).map(row => row.slot)); },
    async latest(user, slot) { return receipts.findLast(row => row.userId === user && row.slot === slot) ?? null; },
    async insert(user, slot, operationId) {
      if (receipts.some(row => row.userId === user && row.operationId === operationId)) return false;
      receipts.push({ userId: user, slot, operationId, createdAt: new Date(now).toISOString() });
      return true;
    },
  };
  const results = await Promise.all(Array.from({ length: 28 }, () => reserveImport(store, userId, now)));
  expect(results.filter(Boolean)).toHaveLength(20);
  expect(await reserveImport(store, 'another-owner', now)).toBe(true);
  now += 3_599_999;
  expect(await reserveImport(store, userId, now)).toBe(false);
  now++;
  expect(await reserveImport(store, userId, now)).toBe(true);
  expect(new Set(receipts.filter(row => row.userId === userId).map(row => row.operationId)).size).toBe(21);
});
