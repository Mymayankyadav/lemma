import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { createMcpHandler } from '../../supabase/functions/mcp/deps.ts'
import type { Context } from '../../supabase/functions/mcp/db.ts'
import { parseMcpReply } from '../../supabase/functions/mcp/protocol.ts'
import { readerConnector } from '../../supabase/functions/mcp/reader-connector.ts'
import { readerSelftest } from '../../supabase/functions/mcp/reader-selftest.ts'
import { buildServer, TOOL_NAMES } from '../../supabase/functions/mcp/server.ts'
import { PdfAssets } from '../../supabase/functions/mcp/reader-pdf-assets.ts'

const secret = 'a'.repeat(48)
const book = randomUUID()
const section = randomUUID()
const turn = randomUUID()
const code = 'DEADBEEF-11223344'
const owner = randomUUID()

function client(c: Context, enabled: boolean) {
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' })
  let count = 0
  const handler = createMcpHandler(() => buildServer(c, undefined, enabled ? readerConnector(c, secret) : undefined))
  const call = async (method: string, params: object = {}) => {
    const id = ++count
    const response = await handler.fetch(new Request('http://localhost/mcp', { method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }))
    assert.equal(response.status, 200)
    const session = response.headers.get('Mcp-Session-Id')
    if (session) headers.set('Mcp-Session-Id', session)
    const text = await response.text()
    assert.ok(!text.includes(secret))
    return parseMcpReply(text, response.headers.get('Content-Type') ?? '', id)
  }
  return { call, tool: (name: string, args: object) => call('tools/call', { name, arguments: args }) }
}

const result = (output: { content: { text: string }[] }) => JSON.parse(output.content[0].text)

Deno.test('reader tools use the study profile, preserve the tool list budget and follow the reader flag', async () => {
  const calls: string[] = []
  const check = { questions: [{ id: 'rank', kind: 'short', prompt: 'What is the rank of the 2 by 2 identity matrix?',
    options: ['Rank 1', 'Rank 2'], answer: '2, since its columns are linearly independent.',
    explanation: 'The columns are the two standard basis vectors.', anchor: { exact: 'identity matrix', prefix: '', suffix: '' } }] }
  const db: Context['db'] = {
    from(table) {
      assert.equal(table, 'lemma_command_resources')
      const query = { select: () => query, eq: () => query, order: () => query, limit: () => ({ data: [], error: null }) }
      return query
    },
    async rpc(name, p) {
      calls.push(name)
      if (name === 'mcp_seen') {
        assert.equal(p?.p_user, owner)
        return { data: null, error: null }
      }
      assert.equal(p?.p_owner, owner)
      if (name === 'reader_connector_read') {
        return { data: { ...(p.p_what === 'reader_books' ? { books: [{ id: book }] } : { id: p.p_id, layer: p.p_layer }),
          nextOffset: null }, error: null }
      }
      if (name === 'reader_connector_write') return { data: { status: 'ok', actionNo: 7 }, error: null }
      assert.equal(name, 'reader_connector_command')
      assert.equal(p.p_code, code)
      const command = p.p_command as { operation: string; expectedVersion?: number; patch?: Record<string, unknown> }
      assert.equal(command.patch?.handoff, undefined)
      if (command.operation === 'next') return { data: { event: { kind: 'quiz', id: turn, version: 1 }, cursor: '0' }, error: null }
      if (command.operation === 'reply') assert.deepEqual(command.patch?.check, check)
      return { data: { status: command.operation === 'reply' ? 'answered' : 'claimed', version: command.expectedVersion! + 1 }, error: null }
    },
  }
  const c = { userId: owner, db }
  const on = client(c, true), off = client(c, false)
  const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'reader-wire-test', version: '1.0.0' } }
  const active = await on.call('initialize', init)
  assert.match(active.instructions, /Never invent page numbers/)
  assert.match(active.instructions, /10-minute listening window/)
  assert.match(active.instructions, /check:\{questions:\[\.\.\.\]\}/)
  assert.doesNotMatch((await off.call('initialize', init)).instructions, /reader_next/)
  const list = await on.call('tools/list')
  assert.equal(list.tools.length, 24)
  assert.deepEqual(list.tools.map((t: { name: string }) => t.name).sort(), [...TOOL_NAMES].sort())
  assert.ok(JSON.stringify(list).length <= 15_000, `tools/list uses ${JSON.stringify(list).length} characters`)
  assert.deepEqual(list.tools.find((t: { name: string }) => t.name === 'get').inputSchema.properties.layer.enum,
    ['original','explained','crash'])
  assert.ok(list.tools.find((t: { name: string }) => t.name === 'read_pages').inputSchema.properties.images)

  assert.equal((await off.tool('get', { what: 'reader_books' })).isError, true)
  const discover = result(await on.tool('get', { what: 'resources' })).reader
  assert.deepEqual(discover.commands.reader_turns, ['claim','renew','reply'])
  assert.equal(discover.question.options, '2–8 distinct nonempty strings for every kind')
  assert.ok(discover.figureV1.$defs)
  assert.deepEqual(discover.figureLimit, { bytes: 65536,
    measure: 'UTF-8 bytes of PostgreSQL jsonb::text, including separator spaces', appliesTo: ['spec', 'figure'] })
  assert.equal(result(await on.tool('get', { what: 'reader_section', id: section, layer: 'crash' })).layer, 'crash')
  assert.equal(result(await on.tool('get', { what: 'reader_next', id: code })).event.id, turn)
  const study = (resource: string, operation: string, expectedVersion: number, patch: object, id?: string) => ({ command: {
    schemaVersion: 1, operationId: randomUUID(), resource, operation, expectedVersion, patch, ...(id ? { target: { id } } : {}),
  } })
  assert.equal((await off.tool('study', study('reader_turns','claim',1,{ handoff: code },turn))).isError, true)
  assert.equal(result(await on.tool('study', study('reader_turns','claim',1,{ handoff: code },turn))).version, 2)
  assert.equal(result(await on.tool('study', study('reader_turns','reply',2,{ handoff: code, claimId: randomUUID(),
    generation: 1, answer: '$Av=\\lambda v$', refs: [{ kind: 'page', page: 1 }], check },turn))).status, 'answered')
  assert.equal(result(await on.tool('study', study('reader_plans','create',0,{ source_id: book }))).actionNo, 7)
  assert.deepEqual(calls, ['mcp_seen','reader_connector_read','reader_connector_command','reader_connector_command',
    'reader_connector_command','reader_connector_write'])
  assert.equal((await readerSelftest(c, readerConnector(c, secret))).ok, true)
  assert.equal((await readerSelftest(c)).ok, true)
})

function pdfFixture() {
  const shapes = [
    '/Unsupported gs 0 0 1 rg 5 5 30 40 re f',
    '1 0 0 rg 5 5 50 60 re f 0 0 0 rg BT /Math 20 Tf 65 100 Td (A) Tj ET 60 29.8 40 .4 re f ' +
    '0 G 1 J 2 w [0 5] 0 d 60 60 m 100 60 l S',
  ]
  const glyph = '600 0 0 0 600 700 d1 0 0 600 700 re f'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ExtGState << /Unsupported 9 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 140] /Resources << /Font << /Math 7 0 R >> >> /Contents 6 0 R >>',
    ...shapes.map(shape => `<< /Length ${shape.length} >>\nstream\n${shape}\nendstream`),
    '<< /Type /Font /Subtype /Type3 /FontBBox [0 0 600 700] /FontMatrix [.001 0 0 .001 0 0] /CharProcs << /A 8 0 R >> /Encoding << /Type /Encoding /Differences [65 /A] >> /FirstChar 65 /LastChar 65 /Widths [600] /Resources <<>> >>',
    `<< /Length ${glyph.length} >>\nstream\n${glyph}\nendstream`, '<< /Type /ExtGState /BM /Hue >>']
  // Keep the page objects past the first range so the Storage path must fetch more bytes.
  let pdf = '%PDF-1.4\n' + ('% PDF storage padding\n'.repeat(4000))
  const offsets = objects.map((object, i) => {
    const position = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return String(position).padStart(10,'0') + ' 00000 n \n'
  })
  return pdf + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
}

async function decodePdfPng(encoded: string) {
  const png = Buffer.from(encoded, 'base64')
  assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10])
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
  const chunks: Buffer[] = []
  for (let i = 8; i < png.length;) {
    const length = png.readUInt32BE(i)
    if (png.subarray(i + 4, i + 8).toString() === 'IDAT') chunks.push(png.subarray(i + 8, i + 8 + length))
    i += length + 12
  }
  const zlib = new Blob([Buffer.concat(chunks)]).stream().pipeThrough(new DecompressionStream('deflate'))
  const scanlines = new Uint8Array(await new Response(zlib).arrayBuffer())
  assert.equal(scanlines.length, height * (1 + width * 4))
  return { width, height, pixel(x: number, y: number) {
    const begin = y * (1 + width * 4)
    assert.equal(scanlines[begin], 1)
    const pixel = [0, 0, 0, 0]
    for (let i = 0; i <= x; i++) for (let n = 0; n < 4; n++) pixel[n] = (pixel[n] + scanlines[begin + 1 + i * 4 + n]) & 255
    return pixel
  } }
}

for (const supportsRanges of [false, true]) Deno.test(`read_pages renders physical pages with split HTTP chunks (${supportsRanges ? 'ranges' : 'full response'})`, async () => {
  const pdf = pdfFixture()
  const bytes = new TextEncoder().encode(pdf)
  const splitAt = pdf.indexOf('50 60 re f') + 1
  const ranges: string[] = []
  let unavailableRange = false
  const controller = new AbortController()
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, signal: controller.signal, onListen: () => {} },
    (request) => {
      const range = supportsRanges && /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('Range') ?? '')
      const start = range ? Number(range[1]) : 0
      const end = range ? Math.min(Number(range[2]) + 1, bytes.length) : bytes.length
      if (unavailableRange && start > 0) return new Response(null, { status: 503 })
      const cut = Math.min(end - 1, Math.max(start + 1, splitAt))
      const body = new ReadableStream<Uint8Array>({
        async start(stream) {
          stream.enqueue(bytes.slice(start, cut))
          await new Promise(resolve => setTimeout(resolve, 10))
          stream.enqueue(bytes.slice(cut, end))
          stream.close()
        },
      })
      if (range) ranges.push(`${start}-${end - 1}`)
      return new Response(body, { status: range ? 206 : 200, headers: {
        'Content-Type': 'application/pdf',
        ...(range ? { 'Content-Length': String(end - start), 'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}` } : {}),
      } })
    })
  let signed = 0
  const project = randomUUID()
  const path = `${owner}/${book}.pdf`
  const db: Context['db'] = {
    async rpc(name, params) {
      assert.equal(name,'reader_connector_access')
      assert.equal(params?.p_owner, owner)
      return { data: true, error: null }
    },
    from(table) {
      const query = { select: () => query, eq: () => query, neq: () => query, order: () => query,
        range: () => ({ data: [{ id: project, slug: 'algebra', title: 'Algebra', status: 'active' }], error: null }),
        limit: () => {
          assert.equal(table, 'sources')
          return { data: [{ id: book, title: 'Matrices', short: 'matrix', storage_path: path, page_count: 1 }], error: null }
        } }
      return query
    },
    storage: { from(bucket) {
      assert.equal(bucket, 'sources')
      return { download() { throw Error('Use a bounded range request') }, createSignedUrl(asset: string, lifetime: number) {
        assert.equal(asset, path)
        assert.equal(lifetime, 60)
        signed++
        return { data: { signedUrl: `http://127.0.0.1:${server.addr.port}/private` }, error: null }
      } }
    } },
  }
  try {
    const on = client({ userId: owner, db }, true)
    const args = { project: 'algebra', source: 'matrix', from: '2', images: true, pdf: true }
    assert.equal((await on.tool('read_pages', { ...args, from: '1', to: '3' })).isError, true)
    assert.equal((await on.tool('read_pages', { ...args, pdf: false })).isError, true)
    assert.equal(signed, 0)
    const page = await on.tool('read_pages', args)
    assert.notEqual(page.isError,true,JSON.stringify(page))
    assert.equal(signed,1)
    assert.equal(page.content[0].text,'Matrices · PDF page 2')
    const visual = page.content[1]
    assert.deepEqual([visual.type, visual.mimeType], ['image', 'image/png'])
    const png = await decodePdfPng(visual.data)
    assert.deepEqual([png.width, png.height], [240, 280])
    assert.deepEqual(png.pixel(20, 240), [255, 0, 0, 255]) // Red box on page 2.
    assert.deepEqual(png.pixel(140, 65), [0, 0, 0, 255]) // Embedded Type 3 glyph.
    assert.deepEqual(png.pixel(200, 100), [255, 255, 255, 255])
    for (const row of [219, 220]) {
      const [red, green, blue, alpha] = png.pixel(140, row)
      assert.ok(red < 220 && red === green && red === blue && alpha === 255, 'The thin fraction rule is visible.')
    }
    assert.deepEqual(png.pixel(130, 160), [0, 0, 0, 255]) // Round cap of a zero-length on-dash.
    assert.deepEqual(png.pixel(135, 160), [255, 255, 255, 255]) // Gap between dots.
    assert.ok(!JSON.stringify(page).includes('/private'))
    if (supportsRanges) assert.deepEqual(ranges, ['0-65535', `65536-${bytes.length - 1}`])
    assert.equal((await on.tool('read_pages', { ...args, from: '3' })).isError, true)

    const unsupported = await on.tool('read_pages', { ...args, from: '1' })
    assert.equal(unsupported.isError, true)
    assert.ok(unsupported.content.every((block: { type: string }) => block.type === 'text'))
    assert.ok(JSON.stringify(unsupported).includes('attach the pages to the chat'))
    assert.ok(!JSON.stringify(unsupported).includes('/private'))
    if (supportsRanges) {
      unavailableRange = true
      const failed = await on.tool('read_pages', args)
      assert.equal(failed.isError, true)
      assert.ok(failed.content[0].text.includes('attach the pages to the chat'))
    }
  } finally { controller.abort(); await server.finished }
})

Deno.test('PDF support-file fetches refuse names outside the pinned package', async () => {
  const assets = new PdfAssets()
  await assert.rejects(assets.fetch({ kind: 'cMapUrl', filename: '../../private.txt' }), /Unknown PDF.js support file/)
  await assert.rejects(assets.fetch({ kind: 'standardFontDataUrl', filename: 'https://example.test/other.pfb' }), /Unknown PDF.js support file/)
})
