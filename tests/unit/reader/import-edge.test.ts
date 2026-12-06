// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { deflateRawSync, gunzipSync, gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { arxivId, downloadArxiv, MAX_ARXIV_BYTES } from '../../../supabase/functions/reader-import/arxiv';
import { readerImport } from '../../../supabase/functions/reader-import/handler';
import { readerOriginal } from '../../../supabase/functions/reader-import/original';
import { reserveImport, type ImportReceipts } from '../../../supabase/functions/reader-import/rate';
import { saveSourceText, storeOriginal } from '../../../supabase/functions/reader-import/source';
import { parseReaderDocument } from '../../../src/reader/doc';
import { structureRows } from '../../../src/features/reader/library/structure';

const userId = '11111111-1111-4111-8111-111111111111';
const pathId = '22222222-2222-4222-8222-222222222222';
const sourceId = '33333333-3333-4333-8333-333333333333';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${encode({ alg: 'HS256' })}.${encode({ role: 'authenticated', sub: userId })}.test`;
const paper = String.raw`\documentclass{article}\begin{document}\section{Proof} Text.\end{document}`;

function sourceTar(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const members = Object.entries(files).flatMap(([name, text]) => {
    const header = Buffer.alloc(512), body = Buffer.from(text);
    header.write(name, 0);
    header.write('0000644\0', 100);
    header.write('0000000\0', 108);
    header.write('0000000\0', 116);
    header.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    header.write('00000000000\0', 136);
    header.fill(32, 148, 156);
    header.write('0', 156);
    header.write('ustar\0', 257);
    header.write('00', 263);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
    return [header, body, Buffer.alloc((512 - body.length % 512) % 512)];
  });
  return new Uint8Array(Buffer.concat([...members, Buffer.alloc(1024)]));
}

function sourceZip(name: string, text: string, method = 0, flags = 0, corrupt = false): Uint8Array<ArrayBuffer> {
  const filename = Buffer.from(name), body = Buffer.from(text);
  const packed = method === 8 ? deflateRawSync(body) : body;
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const checksum = ((crc ^ 0xffffffff) ^ Number(corrupt)) >>> 0;
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
  local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(filename.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt16LE(flags, 8); central.writeUInt16LE(method, 10); central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(body.length, 24); central.writeUInt16LE(filename.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length, 12); end.writeUInt32LE(local.length + filename.length + packed.length, 16);
  return new Uint8Array(Buffer.concat([local, filename, packed, central, filename, end]));
}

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
    expect(arxivId('https://arxiv.org/src/math/0306450v2')).toBe('math/0306450v2');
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

  it.each([
    ['paper.ps', '%!PS-Adobe-3.0\nshowpage', 0, 0, false],
    ['../paper.tex', paper, 0, 0, false],
    ['paper.tex', '', 0, 0, false],
    ['paper.tex', paper, 0, 1, false],
    ['paper.tex', paper, 12, 0, false],
    ['paper.tex', paper, 8, 0, true],
  ] as const)('falls back when a ZIP has no readable source member: %s, method %s', async (name, body, method, flags, corrupt) => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response(sourceZip(name, body, method, flags, corrupt), { headers: { 'Content-Type': 'application/zip' } }))
      .mockResolvedValueOnce(new Response('%PDF-1.7 fallback'));
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(201);
    expect(f.fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/e-print/2411.04120', '/pdf/2411.04120']);
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'pdf' }));
  });

  it.each([0, 8])('retains every original ZIP byte when a safe TeX member uses compression method %s', async method => {
    const bytes = sourceZip('chapters/PAPER.LTX', paper, method);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes));
    const file = await downloadArxiv('2411.04120', fetch);
    expect(fetch).toHaveBeenCalledOnce();
    expect(file.extension).toBe('zip');
    expect(file.bytes).toEqual(bytes);
  });

  it.each([
    ['<!doctype html><html>Source unavailable. \\begin{document}</html>', false],
    ['The source is unavailable.', false],
    ['The source is unavailable.', true],
    ['% A comment mentioning \\documentclass{article}\nSource unavailable.', true],
  ] as const)('falls back for an opaque e-print response without TeX: %s (gzip %s)', async (body, compressed) => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response(compressed ? new Uint8Array(gzipSync(body)) : body,
      { headers: { 'Content-Type': 'application/x-eprint' } })).mockResolvedValueOnce(new Response('%PDF-1.7 fallback'));
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(201);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'pdf' }));
  });

  it.each(['application/postscript', 'application/octet-stream', 'application/x-eprint'])(
    'fetches the PDF when a %s e-print contains gzipped PostScript', async mime => {
    const f = fixture();
    const postscript = new Uint8Array(gzipSync('%!PS-Adobe-3.0\n%%Pages: 1\nshowpage\n'));
    const pdf = '%PDF-1.7 synthetic fixture';
    f.fetch.mockResolvedValueOnce(new Response(postscript, {
      headers: { 'Content-Type': mime, 'Content-Encoding': 'x-gzip' },
    })).mockResolvedValueOnce(new Response(pdf));
    expect((await f.request({ arxiv: 'hep-th/9601001', pathId })).status).toBe(201);
    expect(f.fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/e-print/hep-th/9601001', '/pdf/hep-th/9601001',
    ]);
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({
      extension: 'pdf', bytes: new TextEncoder().encode(pdf),
    }));
  });

  it.each([false, true])('recognizes standalone DVI bytes under an opaque MIME (gzip: %s)', async gzip => {
    const f = fixture();
    const dvi = new Uint8Array([0xf7, 2, 1, 2, 0, 0, 3]);
    f.fetch.mockResolvedValueOnce(new Response(gzip ? new Uint8Array(gzipSync(dvi)) : dvi,
      { headers: { 'Content-Type': 'application/octet-stream' } })).mockResolvedValueOnce(new Response('%PDF-1.7 fallback'));
    expect((await f.request({ arxiv: 'hep-th/9601001', pathId })).status).toBe(201);
    expect(f.fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/e-print/hep-th/9601001', '/pdf/hep-th/9601001']);
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'pdf' }));
  });

  it.each(['%PDF-1.7 rendered document', '<!doctype html><html>Source unavailable</html>'])(
    'fetches the ordinary PDF for a gzip e-print containing a rendering or response page: %s', async body => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response(new Uint8Array(gzipSync(body)), { headers: { 'Content-Type': 'application/octet-stream' } }))
      .mockResolvedValueOnce(new Response('%PDF-1.7 fallback'));
    expect((await f.request({ arxiv: 'hep-th/9601001', pathId })).status).toBe(201);
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'pdf' }));
  });

  it.each(['gzip', 'HTTP-decoded'])('fetches the PDF for a %s multifile PostScript archive without LaTeX', async encoding => {
    const tar = sourceTar({ 'paper.ps': '%!PS-Adobe-3.0\nshowpage\n', 'figure.eps': '%!PS-Adobe-3.0 EPSF-3.0\n' });
    const bytes = encoding === 'gzip' ? new Uint8Array(gzipSync(tar)) : tar;
    const pdf = '%PDF-1.7 multifile fallback';
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'application/x-eprint-tar' } }))
      .mockResolvedValueOnce(new Response(pdf));
    expect((await f.request({ arxiv: 'hep-th/9601001', pathId })).status).toBe(201);
    expect(f.fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/e-print/hep-th/9601001', '/pdf/hep-th/9601001',
    ]);
    expect(f.save).toHaveBeenCalledOnce();
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({
      extension: 'pdf', bytes: new TextEncoder().encode(pdf),
    }));
  });

  it.each(['gzip', 'HTTP-decoded'])('keeps the %s source when LaTeX follows a large image member', async encoding => {
    const tar = sourceTar({ 'figure.eps': '%!PS-Adobe-3.0\n' + '0 '.repeat(35_000), 'chapters/paper.ltx': paper });
    const bytes = encoding === 'gzip' ? new Uint8Array(gzipSync(tar)) : tar;
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes));
    const file = await downloadArxiv('hep-th/9601001', fetch);
    expect(fetch).toHaveBeenCalledOnce();
    expect(file.extension).toBe('tar.gz');
    expect(new Uint8Array(gunzipSync(file.bytes))).toEqual(tar);
    if (encoding === 'gzip') expect(file.bytes).toEqual(bytes);
  });

  it.each(['raw', 'gzip', 'tar.gz', 'decoded tar', 'stored zip', 'deflated zip'])(
    'falls back for auxiliary-only TeX even when it contains nested document markers: %s', async encoding => {
    const macros = String.raw`% Auxiliary commands for paper.ps
\documentclass{article}
\newcommand{\headingexample}{\section{Fake}}
\def\example{\begin{document}Fake text.\end{document}}
\input macros
`;
    const tar = sourceTar({ 'paper.ps': '%!PS-Adobe-3.0\nshowpage\n', 'macros.tex': macros });
    const bytes = encoding === 'raw' ? new TextEncoder().encode(macros)
      : encoding === 'gzip' ? new Uint8Array(gzipSync(macros))
      : encoding === 'tar.gz' ? new Uint8Array(gzipSync(tar)) : encoding === 'decoded tar' ? tar
      : sourceZip('macros.tex', macros, encoding === 'deflated zip' ? 8 : 0);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback', { headers: { 'Content-Type': 'application/pdf' } }));
    expect((await downloadArxiv('hep-th/9601001', fetch)).extension).toBe('pdf');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[1][0])).toBe('https://arxiv.org/pdf/hep-th/9601001');
  });

  it('continues past an auxiliary TeX member to a real paper without changing the archive', async () => {
    const tar = sourceTar({ 'macros.tex': String.raw`\newcommand{\x}{x+y}`, 'paper.tex': paper });
    const bytes = new Uint8Array(gzipSync(tar));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(bytes));
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension: 'tar.gz', bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(['raw', 'gzip', 'tar.gz', 'stored zip', 'deflated zip'])(
    'retains a paper with a literal opening bracket and optional command arguments: %s', async encoding => {
    const body = String.raw`\documentclass{book}
\newcommand{\identity}[1]{#1}
\newtheorem{result}{Theorem}
\begin{document}
[ marks a left delimiter.
\chapter[Short title]{Foundations}
\begin{result}A finite set is finite.\end{result}
\end{document}`;
    const bytes = encoding === 'raw' ? new TextEncoder().encode(body)
      : encoding === 'gzip' ? new Uint8Array(gzipSync(body))
      : encoding === 'tar.gz' ? new Uint8Array(gzipSync(sourceTar({ 'paper.tex': body })))
      : sourceZip('paper.tex', body, encoding === 'deflated zip' ? 8 : 0);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    const extension = encoding === 'raw' ? 'tex' : encoding === 'gzip' ? 'tex.gz' : encoding === 'tar.gz' ? 'tar.gz' : 'zip';
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension, bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([false, true])('retains TeX with a bracket inside a braced short title (gzip: %s)', async compressed => {
    const body = String.raw`\documentclass{article}\begin{document}
\section[{The interval $[0,1)$}]{The half-open interval $[0,1)$} A real result.
\end{document}`;
    const bytes = compressed ? new Uint8Array(gzipSync(body)) : new TextEncoder().encode(body);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension: compressed ? 'tex.gz' : 'tex', bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    String.raw`\usepackage{url}\urldef\dataset\url{https://example.test/Research%20Data}`,
    String.raw`\usepackage{hyperref}\title{\href{https://example.test/Research%20Data}{Experiments}}`,
  ].flatMap(preamble => [false, true].map(compressed => ({ preamble, compressed }))))(
    'retains TeX with a percent-encoded preamble URL (gzip: $compressed, $preamble)', async ({ preamble, compressed }) => {
    const body = String.raw`\documentclass{article}` + '\n' + preamble + '\n' +
      String.raw`\begin{document}\section{Results} A readable result.\end{document}`;
    // In gzip, the URL's percent escape begins in the next probe chunk.
    const source = compressed ? '%' + 'x'.repeat(510 - body.indexOf('%')) + '\n' + body : body;
    if (compressed) expect(source[512]).toBe('%');
    const document = await parseReaderDocument(new File([source], 'paper.tex'));
    expect(document.sections.some(section => section.title === 'Results')).toBe(true);
    const bytes = compressed ? new Uint8Array(gzipSync(source)) : new TextEncoder().encode(source);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    const file = await downloadArxiv('2411.04120', fetch);
    expect(file.extension).toBe(compressed ? 'tex.gz' : 'tex');
    expect(file.bytes).toEqual(bytes);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ['equation', String.raw`\sin(-\theta)=-\sin(\theta)`],
    ['gather*', String.raw`{\angleOnly}`],
    ['displaymath', '(+)=(-)'],
  ].flatMap(([environment, formula]) => ['raw', 'gzip', 'tar.gz', 'decoded tar', 'stored zip', 'deflated zip']
    .map(encoding => ({ environment, formula, encoding }))))(
    'retains equation-only source in supported math environments: $environment ($encoding)', async ({ environment, formula, encoding }) => {
    const body = String.raw`\documentclass{article}\usepackage{amsmath}\title{A mathematical identity}\newcommand{\angleOnly}{\theta}\begin{document}\maketitle` +
      `\\begin{${environment}}${formula}\\end{${environment}}` + String.raw`\end{document}`;
    const document = await parseReaderDocument(new File([body], 'paper.tex'));
    expect(document.warnings).toEqual([]);
    const rows = await structureRows(document, sourceId);
    expect(rows[0].title).toBe('A mathematical identity');
    expect(rows[0].body).toContain(formula);
    expect(document.macros?.[String.raw`\angleOnly`]).toBe(String.raw`\theta`);
    const tar = sourceTar({ 'paper.tex': body });
    const bytes = encoding === 'raw' ? new TextEncoder().encode(body) : encoding === 'gzip' ? new Uint8Array(gzipSync(body))
      : encoding === 'tar.gz' ? new Uint8Array(gzipSync(tar)) : encoding === 'decoded tar' ? tar
      : sourceZip('paper.tex', body, encoding === 'deflated zip' ? 8 : 0);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    const file = await downloadArxiv('2411.04120', fetch);
    const extension = encoding === 'raw' ? 'tex' : encoding === 'gzip' ? 'tex.gz' : encoding.includes('tar') ? 'tar.gz' : 'zip';
    const mime = encoding === 'raw' ? 'text/x-tex' : extension === 'zip' ? 'application/zip' : 'application/gzip';
    expect(file.extension).toBe(extension); expect(file.mime).toBe(mime);
    expect(encoding === 'decoded tar' ? new Uint8Array(gunzipSync(file.bytes)) : file.bytes).toEqual(bytes);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    String.raw`\documentclass{article}\begin{equation}\theta\end{equation}`,
    String.raw`\documentclass{article}\begin{document}\def\example{\begin{equation}\theta\end{equation}}\end{document}`,
    String.raw`\documentclass{article}\begin{document}\begin{equation}\newcommand{\sample}{\theta}\end{equation}\end{document}`,
    '\\documentclass{article}\\begin{document}\\begin{equation}% \\theta\n\\end{equation}\\end{document}',
    String.raw`\documentclass{article}\begin{document}\begin{equation}\label{}\tag{}\nonumber\notag\end{equation}\end{document}`,
    String.raw`\documentclass{article}\begin{document}\begin{align*}&~\notag\end{align*}\end{document}`,
  ].flatMap(body => ['raw', 'gzip'].map(encoding => ({ body, encoding }))))(
    'does not promote empty or auxiliary math to a paper: $encoding ($body)', async ({ body, encoding }) => {
    const bytes = encoding === 'raw' ? new TextEncoder().encode(body) : new Uint8Array(gzipSync(body));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    expect((await downloadArxiv('2411.04120', fetch)).extension).toBe('pdf');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([512, 512 + 65_536].flatMap(boundary => ['environment', 'control word'].map(part => ({ boundary, part }))))(
    'keeps math state across the gzip feed boundary $boundary in $part', async ({ boundary, part }) => {
    const body = String.raw`\documentclass{article}\newcommand{\angleOnly}{\theta}\begin{document}\begin{gather*}{\angleOnly}\end{gather*}\end{document}`;
    const offset = part === 'environment' ? body.indexOf('gather*') + 3 : body.lastIndexOf('\\angleOnly') + 4;
    const padding = '%' + 'x'.repeat(boundary - offset - 2) + '\n';
    expect(new TextEncoder().encode(padding + body.slice(0, offset))).toHaveLength(boundary);
    const bytes = new Uint8Array(gzipSync(padding + body));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension: 'tex.gz', bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    String.raw`\verb|\end{document}|`,
    String.raw`\verb*|% } [ \end{document}|`,
    String.raw`\verb%\end{document}%`,
    ...['verbatim', 'verbatim*', 'lstlisting', 'minted'].map(name =>
      `\\begin{${name}}${name === 'lstlisting' ? '[language=TeX]' : name === 'minted' ? '{latex}' : ''}\n\\end{document}\n\\end \t{${name}}`),
  ].flatMap(literal => ['raw', 'gzip', 'tar.gz', 'deflated zip'].map(encoding => [literal, encoding])))(
    'retains readable source containing literal TeX control words: %s (%s)', async (literal, encoding) => {
    const body = String.raw`\documentclass{article}\newtheorem{result}{Theorem}\begin{document}` + '\n' + literal +
      String.raw`\begin{result}A finite set is finite.\end{result}\end{document}`;
    const bytes = encoding === 'raw' ? new TextEncoder().encode(body) : encoding === 'gzip' ? new Uint8Array(gzipSync(body))
      : encoding === 'tar.gz' ? new Uint8Array(gzipSync(sourceTar({ 'paper.tex': body }))) : sourceZip('paper.tex', body, 8);
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    const extension = encoding === 'raw' ? 'tex' : encoding === 'gzip' ? 'tex.gz' : encoding === 'tar.gz' ? 'tar.gz' : 'zip';
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension, bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(['inline', 'block'])('does not promote an auxiliary-only %s literal to a document', async kind => {
    const example = String.raw`\begin{document}\section{Fake}Example.\end{document}`;
    const body = String.raw`\documentclass{article}` + (kind === 'inline' ? `\\verb|${example}|`
      : `\\begin{verbatim}\n${example}\n\\end{verbatim}`) + String.raw`\newcommand{\x}[1]{#1}`;
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(new Uint8Array(gzipSync(body))))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    expect((await downloadArxiv('2411.04120', fetch)).extension).toBe('pdf');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([512, 512 + 65_536].flatMap(boundary => ['word', 'delimiter', 'environment close'].map(part => ({ boundary, part }))))(
    'keeps literal state across the gzip feed boundary $boundary in $part', async ({ boundary, part }) => {
    const literal = part === 'environment close' ? String.raw`\begin{lstlisting}\end{document}\end` + ' \t{lstlisting}'
      : String.raw`\verb*|\end{document}|`;
    const body = String.raw`\documentclass{article}\begin{document}` + literal + String.raw`A valid body.\end{document}`;
    const offset = part === 'environment close' ? body.indexOf('\\end \t{lstlisting}') + 5
      : body.indexOf('\\verb*|') + (part === 'word' ? 3 : 6);
    const padding = '%' + 'x'.repeat(boundary - offset - 2) + '\n';
    expect(new TextEncoder().encode(padding + body.slice(0, offset))).toHaveLength(boundary);
    const bytes = new Uint8Array(gzipSync(padding + body));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes))
      .mockResolvedValueOnce(new Response('%PDF-1.4 fallback'));
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension: 'tex.gz', bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    String.raw`A plain TeX paper with a readable body.\bye`,
    String.raw`\input amstex\document A legacy AMS-TeX paper.\enddocument`,
    String.raw`\documentstyle{article}\begin{document}A LaTeX 2.09 paper.\end{document}`,
  ])('retains readable legacy TeX source: %s', async body => {
    const bytes = new Uint8Array(gzipSync(body));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(bytes));
    expect(await downloadArxiv('hep-th/9601001', fetch)).toMatchObject({ extension: 'tex.gz', bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each(['missing member', 'partial member', 'missing padding', 'corrupt gzip'])(
    'fetches the PDF when an e-print tar cannot supply its promised TeX: %s', async damage => {
    const tar = sourceTar({ 'paper.tex': paper });
    const length = damage === 'missing member' ? 512 : damage === 'partial member' ? 520
      : damage === 'missing padding' ? 512 + Buffer.byteLength(paper) : tar.length;
    const bytes = new Uint8Array(gzipSync(tar.subarray(0, length)));
    if (damage === 'corrupt gzip') bytes[bytes.length - 8] ^= 1;
    const f = fixture();
    f.fetch.mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'application/x-eprint-tar' } }))
      .mockResolvedValueOnce(new Response('%PDF-1.7 fallback'));
    expect((await f.request({ arxiv: '2411.04120', pathId })).status).toBe(201);
    expect(f.fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/e-print/2411.04120', '/pdf/2411.04120']);
    expect(f.save).toHaveBeenCalledWith(token, userId, pathId, expect.objectContaining({ extension: 'pdf' }));
  });

  it('retains a compressed single-file TeX download', async () => {
    const bytes = new Uint8Array(gzipSync('% Long comment\n'.repeat(1800) + paper));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes));
    const file = await downloadArxiv('2411.04120', fetch);
    expect(file.extension).toBe('tex.gz');
    expect(file.bytes).toEqual(bytes);
  });

  it('recognizes TeX across expanded stream boundaries without retaining the expanded body', async () => {
    const bytes = new Uint8Array(gzipSync('%' + 'x'.repeat(66_042) + '\n' + paper));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes));
    expect(await downloadArxiv('2411.04120', fetch)).toMatchObject({ extension: 'tex.gz', bytes });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('recognizes a gzip-compressed tar source without changing its bytes', async () => {
    const bytes = new Uint8Array(await readFile('tests/fixtures/reader/book.tar.gz'));
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(bytes));
    const file = await downloadArxiv('2411.04120', fetch);
    expect(file.extension).toBe('tar.gz');
    expect(file.bytes).toEqual(bytes);
  });

  it('preserves an arXiv tar source decompressed by HTTP and a plain TeX source with a long preamble', async () => {
    const tar = gunzipSync(await readFile('tests/fixtures/reader/book.tar.gz'));
    const tex = '% arXiv comments\n'.repeat(1_200) + paper;
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(new Uint8Array(tar), { headers: { 'Content-Type': 'application/x-eprint-tar' } }))
      .mockResolvedValueOnce(new Response(tex, { headers: { 'Content-Type': 'application/x-eprint' } }))
      .mockResolvedValueOnce(new Response(tex, { headers: { 'Content-Type': 'application/octet-stream' } }));
    const packed = await downloadArxiv('2411.04120', fetch);
    expect(packed.extension).toBe('tar.gz');
    expect(gunzipSync(packed.bytes)).toEqual(tar);
    for (let attempt = 0; attempt < 2; attempt++) {
      const file = await downloadArxiv('2411.04120', fetch);
      expect(file.extension).toBe('tex');
      expect(new TextDecoder().decode(file.bytes)).toBe(tex);
    }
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

it('indexes a dense PDF page within the existing source-page character limit', async () => {
  let pages: unknown;
  const fetch: typeof globalThis.fetch = async (request, init) => {
    const path = new URL(String(request)).pathname;
    if (path.endsWith('/source_pages')) {
      pages = JSON.parse(String(init?.body));
      return new Response(null, { status: 201 });
    }
    return Response.json({ id: sourceId });
  };
  const db = createClient('https://fixture.test', 'fixture-key', { global: { fetch } });
  const prefix = 'a'.repeat(19_999);
  const page = { page: 1, label: '1', body: `${prefix}🙂more text` };
  await saveSourceText(db, userId, sourceId, { pages: [page], pageCount: 1, outline: [], hasText: true });
  expect(pages).toEqual([{ ...page, body: prefix, source_id: sourceId, user_id: userId }]);
  expect(page.body.endsWith('🙂more text')).toBe(true);
});

it('recovers a committed source reservation when its response is lost', async () => {
  let row: { id: string; status: string; sha256: string } | null = null;
  let storedPath = '';
  let stored: Blob | undefined;
  const fetch: typeof globalThis.fetch = async (request, init) => {
    const url = new URL(String(request));
    const method = init?.method ?? 'GET';
    if (url.pathname.startsWith('/storage/')) {
      storedPath = url.pathname;
      const body = init?.body;
      if (body instanceof FormData) stored = [...body.values()].find(value => value instanceof Blob);
      if (!stored || stored.type !== 'application/pdf') return Response.json({ message: 'Only PDFs are accepted.' }, { status: 415 });
      return Response.json({ Key: storedPath });
    }
    if (method === 'POST') {
      row = { version: 1, storage_path: null, page_count: null, ...JSON.parse(String(init?.body)) };
      return Response.json({ message: 'The response was lost.' }, { status: 503 });
    }
    if (method === 'PATCH' && row) {
      Object.assign(row, JSON.parse(String(init?.body)));
      return Response.json({ id: row.id });
    }
    const sameSource = row && url.searchParams.get('id') === `eq.${row.id}`;
    return Response.json(sameSource ? [row] : []);
  };
  const db = createClient('https://fixture.test', 'fixture-key', { global: { fetch } });
  const id = await storeOriginal(db, userId, pathId, {
    file: new Blob([paper]), filename: 'paper.tex', extension: 'tex', title: 'Paper',
  });
  expect(row).toMatchObject({ id, status: 'ready', user_id: userId, project_id: pathId, bytes: stored?.size,
    storage_path: `${userId}/${id}.pdf`, filename: 'paper.tex' });
  expect(storedPath).toBe(`/storage/v1/object/sources/${userId}/${id}.pdf`);
  expect(await (await readerOriginal(stored!, 'paper.tex')).text()).toBe(paper);
});
