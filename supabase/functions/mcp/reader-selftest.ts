import type { Context } from './db.ts'
import { createMcpHandler } from './deps.ts'
import { parseMcpReply } from './protocol.ts'
import type { ReaderConnector } from './reader-connector.ts'
import { READER_READS } from './reader-read.ts'
import { buildServer } from './server.ts'
import { READER_OPERATIONS } from '../_shared/reader-connector.ts'

/** Protocol, dispatch and flag check without creating actions or waiting for a turn. */
export async function readerSelftest(c: Context, reader?: ReaderConnector) {
  const began = Date.now()
  const name = 'Reader MCP'
  try {
    const handler = createMcpHandler(() => buildServer(c, undefined, reader))
    const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' })
    let sequence = 0
    const fetch = (method: string, params?: object, id?: number) => handler.fetch(new Request('http://localhost/mcp', {
      method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
    }))
    const call = async (method: string, params: object) => {
      const id = ++sequence
      const response = await fetch(method, params, id)
      if (!response.ok) throw Error('Reader MCP protocol failed.')
      const session = response.headers.get('Mcp-Session-Id')
      if (session) headers.set('Mcp-Session-Id', session)
      return parseMcpReply(await response.text(), response.headers.get('Content-Type') ?? '', id)
    }
    const initialize = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: 'lemma-reader-selftest', version: '1.0.0' } })
    if (Boolean(initialize.instructions?.includes('reader_next')) !== Boolean(reader)) throw Error('Reader instructions did not follow the flag.')
    if (!(await fetch('notifications/initialized')).ok) throw Error('Reader MCP notification failed.')
    const books = await call('tools/call', { name: 'get', arguments: { what: 'reader_books', limit: 1 } })
    if (reader ? !Array.isArray(JSON.parse(books.content[0].text).books) : !books.isError) throw Error('Reader books dispatch failed.')
    for (const what of [...READER_READS.slice(1), 'reader_next']) {
      const result = await call('tools/call', { name: 'get', arguments: { what, id: 'bad' } })
      if (!result.isError || !result.content[0].text.includes(reader ? (what === 'reader_next' ? 'handoff code' : 'reader UUID') : 'unavailable')) {
        throw Error('Reader get validation failed.')
      }
    }
    for (const [resource, operations] of Object.entries(READER_OPERATIONS)) {
      const command = { schemaVersion: 1, operationId: crypto.randomUUID(), resource, operation: operations[0] }
      const result = await call('tools/call', { name: 'study', arguments: { command } })
      if (!result.isError || !result.content[0].text.includes(reader ? 'expectedVersion' : 'unavailable')) {
        throw Error('Reader study validation failed.')
      }
    }
    return { name, ok: true, ms: Date.now() - began }
  } catch {
    return { name, ok: false, ms: Date.now() - began, detail: 'Reader MCP dispatch, authorization or validation failed.' }
  }
}
