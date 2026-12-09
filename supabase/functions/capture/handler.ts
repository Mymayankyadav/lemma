export const CAPTURE_FILE_LIMIT = 1_048_576;
const JSON_LIMIT = 128 * 1024;
const MULTIPART_LIMIT = CAPTURE_FILE_LIMIT + 16 * 1024;
const TOKEN = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

type Capture = {kind: 'text' | 'url'; content: string} | {kind: 'file'; content: string; filename: string};
type SubmitCapture = (hash: string, id: string, capture: Capture) => Promise<{id: string} | null>;

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function hashToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) {
    throw new RequestError(413, 'Capture is too large');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, 'Capture is empty');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new RequestError(413, 'Capture is too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

async function parseCapture(request: Request): Promise<Capture> {
  const contentType = request.headers.get('content-type') ?? '';
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  if (type === 'multipart/form-data') {
    const body = await readBody(request, MULTIPART_LIMIT);
    const form = await new Response(body, {headers: {'content-type': contentType}}).formData()
      .catch(() => { throw new RequestError(400, 'Invalid multipart capture'); });
    const entries = [...form.entries()];
    const file = form.get('file');
    if (entries.length !== 1 || !(file instanceof File) || !file.size) {
      throw new RequestError(400, 'Send one non-empty file');
    }
    if (file.size > CAPTURE_FILE_LIMIT) throw new RequestError(413, 'File exceeds 1 MiB');
    const filename = Array.from(file.name.replace(/[\u0000-\u001f\u007f/\\]/g, '_').trim()).slice(0, 200).join('') || 'capture';
    return {kind: 'file', filename, content: base64(new Uint8Array(await file.arrayBuffer()))};
  }
  if (type !== 'application/json') throw new RequestError(415, 'Send JSON or multipart form data');
  const body = await readBody(request, JSON_LIMIT);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(body));
  } catch {
    throw new RequestError(400, 'Invalid capture JSON');
  }
  if (!json || typeof json !== 'object' || Object.keys(json).length !== 1) {
    throw new RequestError(400, 'Send one text or URL field');
  }
  if ('text' in json && typeof json.text === 'string') {
    const content = json.text;
    const trimmed = content.trim();
    if (!trimmed || content.includes('\0')) throw new RequestError(400, 'Invalid capture text');
    // Only the RPC can distinguish an existing legacy key from a new key. It enforces
    // the exact length on new writes even when an old, padded request could replay.
    const boundedText = request.headers.has('idempotency-key') ? trimmed : content;
    if (Array.from(boundedText).length > 8000) throw new RequestError(413, 'Text exceeds 8,000 characters');
    return {kind: 'text', content};
  }
  if ('url' in json && typeof json.url === 'string') {
    const url = URL.parse(json.url);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new RequestError(400, 'Send an HTTP or HTTPS URL without credentials');
    }
    if (url.href.length > 2048) throw new RequestError(413, 'URL exceeds 2,048 characters');
    return {kind: 'url', content: url.href};
  }
  throw new RequestError(400, 'Send one text or URL field');
}

export async function handleCapture(request: Request, submit: SubmitCapture): Promise<Response> {
  const respond = (body: unknown, status: number) =>
    Response.json(body, {status, headers: {'cache-control': 'no-store'}});
  if (request.method !== 'POST') return respond({error: 'Use POST'}, 405);
  const token = request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]+)$/i)?.[1] ?? '';
  if (!TOKEN.test(token)) return respond({error: 'Invalid capture token'}, 401);
  const id = request.headers.get('idempotency-key') ?? crypto.randomUUID();
  if (!UUID.test(id)) return respond({error: 'Invalid idempotency key'}, 400);
  try {
    const capture = await parseCapture(request);
    const result = await submit(await hashToken(token), id, capture);
    return result ? respond(result, 201) : respond({error: 'Invalid capture token'}, 401);
  } catch (cause) {
    if (cause instanceof RequestError) return respond({error: cause.message}, cause.status);
    if (cause && typeof cause === 'object' && 'code' in cause) {
      if (cause.code === '23505') return respond({error: 'Idempotency key already used with different content'}, 409);
      if (cause.code === '22001') return respond({error: 'Text exceeds 8,000 characters'}, 413);
    }
    return respond({error: 'Capture could not be saved'}, 500);
  }
}
