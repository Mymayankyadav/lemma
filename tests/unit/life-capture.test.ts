// @vitest-environment node
import {describe, expect, it, vi} from 'vitest';
import {CAPTURE_FILE_LIMIT, handleCapture, hashToken} from '../../supabase/functions/capture/handler';

const TOKEN = 'ab'.repeat(32);
const HASH = '271a413bd339c5709fdceaec41f14f11e9fbfb5042d72d331c65f32b284cd09a';
const ID = 'b598c3d9-9cf6-4d95-a1a6-451ddca9d9b2';
const url = 'https://capture.example';
function json(body: unknown, token = TOKEN) {
  return new Request(url, {method: 'POST', body: JSON.stringify(body),
    headers: {'content-type': 'application/json', authorization: 'Bearer ' + token, 'idempotency-key': ID}});
}

describe('capture Edge Function', () => {
  it('hashes the bearer and forwards safe text and URLs without fetching the URL', async () => {
    expect(await hashToken(TOKEN)).toBe(HASH);
    const submit = vi.fn(async () => ({id: ID}));
    const text = '    Save this\n\tand this\n';
    expect((await handleCapture(json({text}), submit)).status).toBe(201);
    expect(submit).toHaveBeenLastCalledWith(HASH, ID, {kind: 'text', content: text});
    expect((await handleCapture(json({url: 'https://example.test/page'}), submit)).status).toBe(201);
    expect(submit).toHaveBeenLastCalledWith(HASH, ID, {kind: 'url', content: 'https://example.test/page'});
    expect((await handleCapture(json({url: 'https://owner:credential@example.test'}), submit)).status).toBe(400);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('rejects blank text and counts boundary whitespace toward the capture limit', async () => {
    const submit = vi.fn(async () => ({id: ID}));
    expect((await handleCapture(json({text: '\t  \n'}), submit)).status).toBe(400);
    expect(submit).not.toHaveBeenCalled();
    const text = ' ' + '🧮'.repeat(7999);
    const unkeyed = json({text: text + '\n'});
    unkeyed.headers.delete('idempotency-key');
    expect((await handleCapture(unkeyed, submit)).status).toBe(413);
    expect(submit).not.toHaveBeenCalled();
    submit.mockRejectedValueOnce({code: '22001'});
    expect((await handleCapture(json({text: text + '\n'}), submit)).status).toBe(413);
    expect(submit).toHaveBeenCalledWith(HASH, ID, {kind: 'text', content: text + '\n'});
    expect((await handleCapture(json({text}), submit)).status).toBe(201);
    expect(submit).toHaveBeenCalledWith(HASH, ID, {kind: 'text', content: text});
  });

  it('returns a conflict for a changed-content retry and keeps other save failures generic', async () => {
    const submit = vi.fn()
      .mockResolvedValueOnce({id: ID})
      .mockRejectedValueOnce({code: '23505', message: 'Capture request id was already used'})
      .mockRejectedValueOnce({code: '54000', message: 'Internal database details'});
    expect((await handleCapture(json({text: 'First'}), submit)).status).toBe(201);
    const conflict = await handleCapture(json({text: 'Changed'}), submit);
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({error: 'Idempotency key already used with different content'});
    const failure = await handleCapture(json({text: 'Changed'}), submit);
    expect(failure.status).toBe(500);
    expect(await failure.json()).toEqual({error: 'Capture could not be saved'});
  });

  it('refuses revoked and malformed credentials', async () => {
    const submit = vi.fn(async () => null);
    const rejected = await handleCapture(json({text: 'hello'}), submit);
    expect(rejected.status).toBe(401);
    expect(submit).toHaveBeenCalledWith(HASH, ID, {kind: 'text', content: 'hello'});
    expect(await rejected.json()).toEqual({error: 'Invalid capture token'});
    expect((await handleCapture(json({text: 'hello'}, 'malformed'), submit)).status).toBe(401);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('rejects an oversized stream without a content-length header', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(129 * 1024));
        controller.close();
      },
    });
    const request = new Request(url, {method: 'POST', body, duplex: 'half',
      headers: {'content-type': 'application/json', authorization: 'Bearer ' + TOKEN}} as RequestInit);
    const submit = vi.fn();
    expect((await handleCapture(request, submit)).status).toBe(413);
    expect(submit).not.toHaveBeenCalled();
    expect((await handleCapture(json({text: '🧮'.repeat(8001)}), submit)).status).toBe(413);
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps an uploaded file as bytes and enforces the per-file size limit', async () => {
    const upload = (bytes: Uint8Array<ArrayBuffer>) => {
      const body = new FormData();
      body.set('file', new Blob([bytes]), 'notes.txt');
      return new Request(url, {method: 'POST', body,
        headers: {authorization: 'Bearer ' + TOKEN, 'idempotency-key': ID}});
    };
    const submit = vi.fn(async () => ({id: ID}));
    expect((await handleCapture(upload(new Uint8Array([0x61, 0x62, 0x63])), submit)).status).toBe(201);
    expect(submit).toHaveBeenLastCalledWith(HASH, ID, {kind: 'file', filename: 'notes.txt', content: 'YWJj'});
    expect((await handleCapture(upload(new Uint8Array(CAPTURE_FILE_LIMIT + 1)), submit)).status).toBe(413);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
