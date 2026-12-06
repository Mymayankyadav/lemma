const origin = 'https://arxiv.org';
const identifier = /^(?:\d{4}\.\d{4,5}|[a-z][a-z0-9.-]*\/\d{7})(?:v[1-9]\d*)?$/i;
const redirect = new Set([301, 302, 303, 307, 308]);
export const MAX_ARXIV_BYTES = 50 * 1024 * 1024;

export class ImportProblem extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function arxivId(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 300) return null;
  let value = input.trim().replace(/^arxiv:\s*/i, '');
  if (/^https?:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.origin !== origin || url.username || url.password) return null;
      const path = /^\/(?:abs|pdf|e-print|src|format|html)\/(.+?)\/?$/.exec(url.pathname);
      if (!path) return null;
      value = path[1].replace(/\.pdf$/i, '');
    } catch { return null; }
  }
  return identifier.test(value) ? value.replace(/V(\d+)$/, 'v$1') : null;
}

async function fromArxiv(url: URL, fetcher: typeof fetch, signal: AbortSignal): Promise<Response> {
  for (let hops = 0; hops < 4; hops++) {
    if (url.origin !== origin || url.username || url.password)
      throw new ImportProblem(502, 'arXiv redirected outside arxiv.org.');
    const response = await fetcher(url, { redirect: 'manual', signal });
    if (!redirect.has(response.status)) return response;
    await response.body?.cancel().catch(() => undefined);
    const target = response.headers.get('Location');
    if (!target) break;
    try { url = new URL(target, url); }
    catch { break; }
  }
  throw new ImportProblem(502, 'arXiv redirected without returning a file.');
}

export async function boundedBody(response: Pick<Response, 'body' | 'headers'>, limit: number, problem: ImportProblem): Promise<Uint8Array<ArrayBuffer>> {
  const advertised = response.headers.get('Content-Length');
  if (advertised !== null && Number(advertised) > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw problem;
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw problem;
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export interface ArxivFile {
  id: string;
  bytes: Uint8Array<ArrayBuffer>;
  extension: 'pdf' | 'tex' | 'zip' | 'tar.gz' | 'tex.gz';
  mime: 'application/pdf' | 'text/x-tex' | 'application/zip' | 'application/gzip';
}

function isTex(text: string): boolean {
  return !text.includes('\0') && /\\(?:document(?:class|style)|begin\s*\{|input\b|def\s*\\|section\s*\{|bye\b)/.test(text);
}

function isTar(bytes: Uint8Array) {
  if (bytes.length < 512 || new TextDecoder().decode(bytes.subarray(257, 262)) !== 'ustar') return false;
  const expected = new TextDecoder().decode(bytes.subarray(148, 156)).split('\0', 1)[0].trim();
  if (!/^[0-7]+$/.test(expected)) return false;
  const checksum = bytes.subarray(0, 512).reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
  return checksum === Number.parseInt(expected, 8);
}
const tooLarge = new ImportProblem(413, 'Choose a file no larger than 50 MB.');

async function gzipExtension(bytes: Uint8Array<ArrayBuffer>): Promise<'tex.gz' | 'tar.gz'> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const prefix = new Uint8Array(512);
  let size = 0;
  try {
    while (size < prefix.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = Math.min(value.byteLength, prefix.length - size);
      prefix.set(value.subarray(0, take), size);
      size += take;
    }
    if (size === prefix.length && isTar(prefix)) return 'tar.gz';
    if (!size || prefix.subarray(0, size).includes(0)) throw new Error('Unrecognized source archive.');
    return 'tex.gz';
  } catch { throw new ImportProblem(422, 'The arXiv source archive could not be read.'); }
  finally { await reader.cancel().catch(() => undefined); }
}

async function readFile(response: Response, id: string, pdfOnly: boolean, limit: number): Promise<ArxivFile | null> {
  const bytes = await boundedBody(response, limit, tooLarge);
  const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  // The e-print endpoint can serve legacy renderings for papers without TeX source.
  if (!pdfOnly && (mime === 'application/postscript' || mime === 'application/x-dvi')) return null;
  if (!pdfOnly && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const extension = await gzipExtension(bytes);
    return { id, bytes, extension, mime: 'application/gzip' };
  }
  if (!pdfOnly && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)
    return { id, bytes, extension: 'zip', mime: 'application/zip' };
  // Fetch may decode arXiv's Content-Encoding before the archive reaches us.
  if (!pdfOnly && isTar(bytes)) {
    const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return { id, bytes: await boundedBody(new Response(compressed), limit, tooLarge), extension: 'tar.gz', mime: 'application/gzip' };
  }
  const decoder = new TextDecoder();
  const prefix = decoder.decode(bytes.subarray(0, 1024));
  if (/^\s*%PDF-[12]\.\d/.test(prefix)) return { id, bytes, extension: 'pdf', mime: 'application/pdf' };
  if (!pdfOnly && bytes.length && !bytes.includes(0) &&
      (mime === 'application/x-eprint' || (mime !== 'text/html' && isTex(decoder.decode(bytes))))) {
    return { id, bytes, extension: 'tex', mime: 'text/x-tex' };
  }
  return null;
}

/** Only source-unavailable responses or a successful response without a file fall back to PDF. */
export async function downloadArxiv(id: string, fetcher = fetch, limit = MAX_ARXIV_BYTES): Promise<ArxivFile> {
  if (arxivId(id) !== id) throw new ImportProblem(400, 'Enter an arXiv ID or a link from arxiv.org.');
  const signal = AbortSignal.timeout(20_000);
  const get = (route: string) => fromArxiv(new URL(`${origin}/${route}/${id}`), fetcher, signal);
  try {
    const source = await get('e-print');
    if (source.ok) {
      const file = await readFile(source, id, false, limit);
      if (file) return file;
    } else {
      await source.body?.cancel().catch(() => undefined);
      if (![404, 410].includes(source.status)) throw new ImportProblem(502, 'arXiv could not return the source. Try again.');
    }
    const pdf = await get('pdf');
    if (pdf.ok) {
      const file = await readFile(pdf, id, true, limit);
      if (file) return file;
      throw new ImportProblem(422, 'The arXiv file could not be read.');
    }
    await pdf.body?.cancel().catch(() => undefined);
    if ([404, 410].includes(pdf.status)) throw new ImportProblem(404, 'This paper could not be found on arXiv.');
    throw new ImportProblem(502, 'arXiv could not return the PDF. Try again.');
  } catch (error) {
    if (error instanceof ImportProblem) throw error;
    throw new ImportProblem(502, 'Could not reach arXiv. Try again.');
  }
}
