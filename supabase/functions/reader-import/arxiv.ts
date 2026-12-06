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

/** Bounded lexical evidence of a paper, excluding comments and macro definitions. */
function texProbe() {
  let found = false, invalid = false, comment = false, escaped = false, word: string | null = null;
  let depth = 0, optional = 0, optionalBraces = 0, body = false, visible = false, plain = false;
  let argument = '', capture = '', value = '';
  let definitions = 0, definitionDepth = 0, unbracedName = false;
  let verbPending = 0, inlineDelimiter = '', literalSuffix = '', literalMatch = 0, literalText = false;
  let urlArgument = '', urlBraces = 0;
  let math = '', mathVisible = false;
  const command = (name: string) => {
    if (definitions) {
      if (unbracedName && depth === definitionDepth) { definitions--; unbracedName = false; }
      return;
    }
    const groups = /^(?:def|gdef|edef|xdef)$/.test(name) ? 1
      : /^(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|newtheorem)$/.test(name) ? 2
      : /^(?:newenvironment|renewenvironment)$/.test(name) ? 3 : 0;
    if (groups) {
      definitions = groups; definitionDepth = depth;
      unbracedName = /^(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)$/.test(name);
      return;
    }
    if (name === 'verb') { verbPending = 1; return; }
    if (name === 'url' || name === 'href') { urlArgument = name; return; }
    // Formula commands can be the only visible content, including inside groups.
    // Keep this evidence inside a real display, outside definitions and metadata.
    if (math && !capture && !/^(?:begin|end|label|tag|nonumber|notag)$/.test(name)) mathVisible = true;
    if (depth) { if (capture === 'heading') value += name; return; }
    if (name === 'begin' || name === 'end') argument = name;
    else if (math && /^(?:label|tag)$/.test(name)) argument = 'math metadata';
    else if (/^(?:part|chapter|section|subsection|subsubsection)$/.test(name)) argument = 'heading';
    else if (name === 'document') body = true; // AMS-TeX.
    else if (name === 'bye' || name === 'enddocument') found ||= visible || plain;
  };
  const closeLiteral = () => {
    if (literalText) {
      if (body) visible = true;
      if (capture === 'heading' && value.length < 64) value += 'code';
    }
    literalText = false;
  };
  const feed = (text: string) => {
    for (const char of text) {
      if (char === '\0') invalid = true;
      // Literal examples may contain every TeX control character. Consume them
      // before comments, commands and grouping, keeping state across chunks.
      if (inlineDelimiter) {
        if (char === inlineDelimiter) { inlineDelimiter = ''; closeLiteral(); }
        else if (char === '\n' || char === '\r') { inlineDelimiter = ''; literalText = false; }
        else if (!/\s/.test(char)) literalText = true;
        continue;
      }
      if (literalSuffix) {
        if (literalMatch === 4 && /\s/.test(char)) continue;
        const expected = literalMatch < 4 ? '\\end'[literalMatch] : literalMatch === 4 ? '{' : literalSuffix[literalMatch - 5];
        if (char === expected) {
          literalMatch++;
          if (literalMatch === 5 + literalSuffix.length) { literalSuffix = ''; literalMatch = 0; closeLiteral(); }
        } else {
          literalText ||= literalMatch > 0 || !/\s/.test(char);
          literalMatch = char === '\\' ? 1 : 0;
        }
        continue;
      }
      if (comment) { if (char === '\n' || char === '\r') comment = false; continue; }
      if (optional) {
        // Braces shield delimiters in optional arguments such as a short title.
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '%') comment = true;
        else if (char === '{') optionalBraces++;
        else if (char === '}') optionalBraces = Math.max(0, optionalBraces - 1);
        else if (!optionalBraces && char === '[') optional++;
        else if (!optionalBraces && char === ']') optional--;
        continue;
      }
      if (word !== null) {
        if (/[a-z@]/i.test(char)) { word = word.length < 32 ? word + char : 'unsupported-command'; continue; }
        command(word); word = null;
      }
      if (urlArgument) {
        // The first URL argument is literal, so % does not start a TeX comment.
        if (urlBraces) {
          if (escaped) escaped = false;
          else if (char === '\\') escaped = true;
          else if (char === '{') urlBraces++;
          else if (char === '}') {
            if (--urlBraces === 0) { urlArgument = ''; closeLiteral(); }
          } else if (urlArgument === 'url' && !/\s/.test(char)) literalText = true;
          continue;
        }
        if (/\s/.test(char)) continue;
        if (char === '{') { urlBraces = 1; literalText = false; continue; }
        urlArgument = '';
      }
      if (verbPending) {
        if (verbPending === 1 && char === '*') { verbPending = 2; continue; }
        verbPending = 0;
        if (!/\s/.test(char)) { inlineDelimiter = char; literalText = false; }
        continue;
      }
      if (escaped) {
        escaped = false;
        if (/[a-z@]/i.test(char)) word = char;
        else if (body && !definitions && !/\s/.test(char)) visible = true;
        continue;
      }
      if (char === '%') { comment = true; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (!depth && char === '[' && (argument || definitions)) { optional = 1; continue; }
      if (argument) {
        if (/\s/.test(char) || char === '*') continue;
        if (char === '{') { capture = argument; value = ''; }
        else if (argument === 'end') found ||= visible || plain; // Plain TeX's bare \end.
        argument = '';
      }
      if (char === '{') { if (definitions && depth === definitionDepth) unbracedName = false; depth++; continue; }
      if (char === '}') {
        depth = Math.max(0, depth - 1);
        if (definitions && depth === definitionDepth) definitions--;
        if (!depth && capture) {
          if (capture === 'begin' && value.trim() === 'document') body = true;
          if (capture === 'begin' && body && !math && /^(?:equation|align|gather|multline|displaymath|alignat|flalign)\*?$/.test(value.trim())) {
            math = value.trim(); mathVisible = false;
          }
          if (capture === 'end' && math && value.trim() === math) {
            visible ||= mathVisible; math = ''; mathVisible = false;
          }
          if (capture === 'begin' && /^(?:verbatim\*?|lstlisting|minted)$/.test(value.trim())) {
            literalSuffix = value.trim() + '}'; literalMatch = 0; literalText = false;
          }
          if (capture === 'end' && value.trim() === 'document') { found ||= visible; body = false; math = ''; mathVisible = false; }
          if (capture === 'heading' && value.trim()) found = true;
          capture = ''; value = '';
        }
        continue;
      }
      if (capture) { if (value.length < 64) value += char; continue; }
      if (math && !definitions && !/[\s&~^_]/.test(char)) mathVisible = true;
      if (!definitions && /[\p{L}\p{N}$]/u.test(char)) {
        if (!depth) plain = true;
        if (body) visible = true;
      }
    }
  };
  return { feed, result: () => { feed('\n'); return !invalid && (found || (body && visible) || (argument === 'end' && plain)); } };
}

function legacyRendering(bytes: Uint8Array): boolean {
  return (bytes[0] === 0xf7 && [2, 3, 7].includes(bytes[1])) ||
    /^\s*%!PS(?:-|\s|$)/.test(new TextDecoder().decode(bytes.subarray(0, 128)));
}

function isTar(bytes: Uint8Array) {
  if (bytes.length < 512 || new TextDecoder().decode(bytes.subarray(257, 262)) !== 'ustar') return false;
  const expected = new TextDecoder().decode(bytes.subarray(148, 156)).split('\0', 1)[0].trim();
  if (!/^[0-7]+$/.test(expected)) return false;
  const checksum = bytes.subarray(0, 512).reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
  return checksum === Number.parseInt(expected, 8);
}
const tooLarge = new ImportProblem(413, 'Choose a file no larger than 50 MB.');

function archivePath(name: string): string | null {
  if (!name || /^[\/\\]|^[a-z][a-z0-9+.-]*:|[\\\u0000-\u001f\u007f]/i.test(name)) return null;
  const parts: string[] = [];
  for (const part of name.split('/')) {
    if (part === '..') { if (parts.pop() === undefined) return null; }
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/') || null;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

async function validZipMember(bytes: Uint8Array<ArrayBuffer>, method: number, size: number, checksum: number) {
  const stream = new Blob([bytes]).stream();
  const reader = (method === 8 ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream).getReader();
  let expanded = 0, crc = 0xffffffff;
  const probe = texProbe(), decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      expanded += value.byteLength;
      if (expanded > size) return { valid: false, source: false };
      for (const byte of value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
      probe.feed(decoder.decode(value, { stream: true }));
    }
    probe.feed(decoder.decode());
    return { valid: expanded === size && ((crc ^ 0xffffffff) >>> 0) === checksum, source: probe.result() };
  } catch { return { valid: false, source: false }; }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** Match the document reader's supported ZIP members without retaining expanded files. */
async function zipHasSource(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true), u32 = (at: number) => view.getUint32(at, true);
  try {
    let end = view.byteLength - 22;
    const earliest = Math.max(0, end - 65_535);
    while (end >= earliest && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== view.byteLength)) end--;
    if (end < earliest) throw new Error('Missing ZIP directory.');
    const count = u16(end + 10), directory = u32(end + 16), directoryEnd = directory + u32(end + 12);
    if (count > 10_000 || u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || directoryEnd > end)
      throw new Error('Unsupported ZIP directory.');
    let offset = directory, expanded = 0;
    const seen = new Set<string>();
    for (let entry = 0; entry < count; entry++) {
      if (offset + 46 > directoryEnd || u32(offset) !== 0x02014b50) throw new Error('Truncated ZIP directory.');
      const flags = u16(offset + 8), method = u16(offset + 10), checksum = u32(offset + 16);
      const packed = u32(offset + 20), size = u32(offset + 24), local = u32(offset + 42);
      const nameEnd = offset + 46 + u16(offset + 28), next = nameEnd + u16(offset + 30) + u16(offset + 32);
      if (next > directoryEnd) throw new Error('Truncated ZIP member.');
      const name = new TextDecoder().decode(bytes.subarray(offset + 46, nameEnd));
      offset = next;
      const path = archivePath(name);
      if (!path || name.endsWith('/') || (flags & 1) || (method !== 0 && method !== 8)) continue;
      if (expanded + size > 4 * MAX_ARXIV_BYTES) break;
      if (local + 30 > directory || u32(local) !== 0x04034b50) continue;
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      if (start + packed > directory || (method === 0 && packed !== size)) continue;
      expanded += size;
      if (!seen.has(path) && /\.(?:tex|ltx|latex)$/i.test(path)) {
        const member = await validZipMember(bytes.subarray(start, start + packed), method, size, checksum);
        if (member.valid) { seen.add(path); if (member.source) return true; }
      }
    }
    return false;
  } catch { return false; }
}

async function archiveExtension(bytes: Uint8Array<ArrayBuffer>, gzip: boolean): Promise<'tex.gz' | 'tar.gz' | null> {
  const stream = new Blob([bytes]).stream();
  const reader = (gzip ? stream.pipeThrough(new DecompressionStream('gzip')) : stream).getReader();
  let chunk: Uint8Array = new Uint8Array(), offset = 0, expanded = 0;
  const limit = 4 * MAX_ARXIV_BYTES;
  // Inspect headers without retaining expanded member bodies. This shares the
  // document reader's expansion ceiling even for a highly compressed e-print.
  const consume = async (length: number, output?: Uint8Array, inspect?: (bytes: Uint8Array) => void): Promise<number> => {
    let size = 0;
    while (size < length) {
      if (offset === chunk.length) {
        const next = await reader.read();
        if (next.done) break;
        expanded += next.value.byteLength;
        if (expanded > limit) throw new Error('Archive expansion limit exceeded.');
        chunk = next.value;
        offset = 0;
      }
      const take = Math.min(chunk.length - offset, length - size);
      const part = chunk.subarray(offset, offset + take);
      output?.set(part, size);
      inspect?.(part);
      offset += take;
      size += take;
    }
    return size;
  };
  try {
    const header = new Uint8Array(512);
    const length = await consume(header.length, header);
    if (length === header.length && header.every(byte => byte === 0)) return null;
    if (length !== header.length || !isTar(header)) {
      const prefix = new TextDecoder().decode(header.subarray(0, length));
      if (legacyRendering(header.subarray(0, length)) || /^\s*(?:%PDF-[12]\.\d|<!doctype\s+html|<html\b)/i.test(prefix)) return null;
      const probe = texProbe(), decoder = new TextDecoder(), buffer = new Uint8Array(64 * 1024);
      probe.feed(decoder.decode(header.subarray(0, length), { stream: true }));
      for (;;) {
        const count = await consume(buffer.length, buffer);
        if (!count) break;
        if (expanded > MAX_ARXIV_BYTES) return null;
        probe.feed(decoder.decode(buffer.subarray(0, count), { stream: true }));
      }
      probe.feed(decoder.decode());
      return probe.result() ? 'tex.gz' : null;
    }
    const seen = new Set<string>();
    const text = (start: number, end: number) => new TextDecoder().decode(header.subarray(start, end)).split('\0', 1)[0];
    for (let entry = 0; entry < 10_000; entry++) {
      if (header.every(byte => byte === 0)) return null;
      if (!isTar(header)) throw new Error('Invalid source archive header.');
      const octal = text(124, 136).trim();
      const size = /^[0-7]+$/.test(octal) ? Number.parseInt(octal, 8) : NaN;
      const padded = Math.ceil(size / 512) * 512;
      if (!Number.isSafeInteger(size) || padded > limit) throw new Error('Invalid archive member size.');
      const name = [text(345, 500), text(0, 100)].filter(Boolean).join('/');
      const path = archivePath(name);
      const regular = path && (header[156] === 0 || header[156] === 48);
      const candidate = regular && !seen.has(path) && /\.(?:tex|ltx|latex)$/i.test(path);
      if (regular) seen.add(path);
      if (candidate) {
        const probe = texProbe(), decoder = new TextDecoder();
        if (await consume(size, undefined, part => probe.feed(decoder.decode(part, { stream: true }))) !== size ||
            await consume(padded - size) !== padded - size) return null;
        probe.feed(decoder.decode());
        if (probe.result()) {
          // Verify the complete gzip stream even after finding a readable member.
          await consume(limit);
          return 'tar.gz';
        }
      } else if (await consume(padded) !== padded) return null;
      if (await consume(header.length, header) !== header.length) throw new Error('Truncated source archive.');
    }
    throw new Error('Archive entry limit exceeded.');
  } catch { return null; }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

async function readFile(response: Response, id: string, pdfOnly: boolean, limit: number): Promise<ArxivFile | null> {
  const bytes = await boundedBody(response, limit, tooLarge);
  const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  // The e-print endpoint can serve legacy renderings for papers without TeX source.
  if (!pdfOnly && (mime === 'application/postscript' || mime === 'application/x-dvi' || legacyRendering(bytes))) return null;
  if (!pdfOnly && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const extension = await archiveExtension(bytes, true);
    if (!extension) return null;
    return { id, bytes, extension, mime: 'application/gzip' };
  }
  if (!pdfOnly && bytes[0] === 0x50 && bytes[1] === 0x4b &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06)))
    return await zipHasSource(bytes) ? { id, bytes, extension: 'zip', mime: 'application/zip' } : null;
  // Fetch may decode arXiv's Content-Encoding before the archive reaches us.
  if (!pdfOnly && isTar(bytes)) {
    if (!await archiveExtension(bytes, false)) return null;
    const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return { id, bytes: await boundedBody(new Response(compressed), limit, tooLarge), extension: 'tar.gz', mime: 'application/gzip' };
  }
  const decoder = new TextDecoder();
  const prefix = decoder.decode(bytes.subarray(0, 1024));
  if (/^\s*%PDF-[12]\.\d/.test(prefix)) return { id, bytes, extension: 'pdf', mime: 'application/pdf' };
  if (!pdfOnly && bytes.length && mime !== 'text/html' && !/^\s*(?:<!doctype\s+html|<html\b)/i.test(prefix)) {
    const probe = texProbe();
    probe.feed(decoder.decode(bytes));
    if (probe.result()) return { id, bytes, extension: 'tex', mime: 'text/x-tex' };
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
