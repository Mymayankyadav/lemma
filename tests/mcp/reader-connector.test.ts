import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { createMcpHandler } from '../../supabase/functions/mcp/deps.ts'
import type { Context } from '../../supabase/functions/mcp/db.ts'
import { parseMcpReply } from '../../supabase/functions/mcp/protocol.ts'
import { readerConnector } from '../../supabase/functions/mcp/reader-connector.ts'
import { readerSelftest } from '../../supabase/functions/mcp/reader-selftest.ts'
import { buildServer, TOOL_NAMES } from '../../supabase/functions/mcp/server.ts'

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
  const db: Context['db'] = {
    from(table) {
      assert.equal(table, 'lemma_command_resources')
      const query = { select: () => query, eq: () => query, order: () => query, limit: () => ({ data: [], error: null }) }
      return query
    },
    async rpc(name, p) {
      calls.push(name)
      assert.equal(p?.p_owner, owner)
      if (name === 'reader_connector_read') {
        return { data: { ...(p.p_what === 'reader_books' ? { books: [{ id: book }] } : { id: p.p_id, layer: p.p_layer }),
          nextOffset: null }, error: null }
      }
      if (name === 'reader_connector_write') return { data: { status: 'ok', actionNo: 7 }, error: null }
      assert.equal(name, 'reader_connector_command')
      assert.equal(p.p_code, code)
      const command = p.p_command as { operation: string; expectedVersion?: number; patch?: { handoff?: string; answer?: string } }
      assert.equal(command.patch?.handoff, undefined)
      if (command.operation === 'next') return { data: { event: { kind: 'quiz', id: turn, version: 1 }, cursor: '0' }, error: null }
      return { data: { status: command.operation === 'reply' ? 'answered' : 'claimed', version: command.expectedVersion! + 1 }, error: null }
    },
  }
  const c = { userId: owner, db }
  const on = client(c, true), off = client(c, false)
  const init = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'reader-wire-test', version: '1.0.0' } }
  const active = await on.call('initialize', init)
  assert.match(active.instructions, /Never invent page numbers/)
  assert.match(active.instructions, /10-minute listening window/)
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
  assert.ok(discover.figureV1.$defs)
  assert.equal(result(await on.tool('get', { what: 'reader_section', id: section, layer: 'crash' })).layer, 'crash')
  assert.equal(result(await on.tool('get', { what: 'reader_next', id: code })).event.id, turn)
  const study = (resource: string, operation: string, expectedVersion: number, patch: object, id?: string) => ({ command: {
    schemaVersion: 1, operationId: randomUUID(), resource, operation, expectedVersion, patch, ...(id ? { target: { id } } : {}),
  } })
  assert.equal((await off.tool('study', study('reader_turns','claim',1,{ handoff: code },turn))).isError, true)
  assert.equal(result(await on.tool('study', study('reader_turns','claim',1,{ handoff: code },turn))).version, 2)
  assert.equal(result(await on.tool('study', study('reader_turns','reply',2,{ handoff: code, claimId: randomUUID(),
    generation: 1, answer: '$Av=\\lambda v$', refs: [{ kind: 'page', page: 1 }] },turn))).status, 'answered')
  assert.equal(result(await on.tool('study', study('reader_plans','create',0,{ source_id: book }))).actionNo, 7)
  assert.deepEqual(calls, ['reader_connector_read','reader_connector_command','reader_connector_command',
    'reader_connector_command','reader_connector_write'])
  assert.equal((await readerSelftest(c, readerConnector(c, secret))).ok, true)
  assert.equal((await readerSelftest(c)).ok, true)
})

function pdfFixture() {
  const shapes = ['0 0 1 rg 5 5 30 40 re f', '1 0 0 rg 5 5 50 60 re f']
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources <<>> /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 140] /Resources <<>> /Contents 6 0 R >>',
    ...shapes.map(shape => `<< /Length ${shape.length} >>\nstream\n${shape}\nendstream`)]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const position = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return String(position).padStart(10,'0') + ' 00000 n \n'
  })
  return pdf + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
}

Deno.test('read_pages sends the selected visual PDF page and bounds image requests', async () => {
  const pdf = pdfFixture()
  const controller = new AbortController()
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, signal: controller.signal, onListen: () => {} },
    () => new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'Content-Length': String(pdf.length), 'Accept-Ranges': 'bytes' } }))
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
          return { data: [{ id: book, title: 'Matrices', short: 'matrix', storage_path: path, page_count: 2 }], error: null }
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
    const visual = page.content.at(-1)
    if (Deno.env.get('READER_TEST_PNG') === '1') assert.equal(visual.type, 'image')
    if (visual.type === 'image') {
      assert.equal(visual.mimeType,'image/png')
      const bytes = Buffer.from(visual.data,'base64')
      assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],[240,280])
    } else {
      assert.equal(visual.resource.mimeType,'application/pdf')
      assert.equal(visual.resource.uri,`lemma:reader/${book}/pdf/2`)
      const { getDocument } = await import('npm:pdfjs-dist@6.4.299/legacy/build/pdf.mjs')
      const task = getDocument({ data: Uint8Array.from(Buffer.from(visual.resource.blob,'base64')) })
      try {
        const extracted = await task.promise
        assert.equal(extracted.numPages,1)
        assert.equal((await extracted.getPage(1)).getViewport({ scale: 1 }).width,120)
      } finally { await task.destroy() }
    }
    assert.ok(!JSON.stringify(page).includes('/private'))
  } finally { controller.abort(); await server.finished }
})
