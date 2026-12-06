import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import figures from '../../../contracts/v2/reader-figure.fixtures.json'
import { READER_WAIT_MS, READER_WINDOW_MINUTES } from '../../../supabase/functions/_shared/reader-connector'
import { readerConnector } from '../../../supabase/functions/mcp/reader-connector'
import type { Context } from '../../../supabase/functions/mcp/db'
import { readReader, READER_READS } from '../../../supabase/functions/mcp/reader-read'
import type { StudyInput } from '../../../supabase/functions/mcp/tools/study'

const secret = 'a'.repeat(48)
const code = 'ABCDABCD-01234567'
const book = randomUUID()
const section = randomUUID()
const record = randomUUID()
const owner = randomUUID()
const hash = '5'.repeat(64)
const read = (context: Context, args: Parameters<typeof readReader>[1]) => readReader(context, args, hash)
const cites = [{ kind: 'section', section_id: section }]

function setup() {
  const rpc = vi.fn(async (_name: string, _params: Record<string, unknown>) => ({ data: { nextOffset: null }, error: null }))
  const context = { userId: owner, db: { rpc, from: () => { throw Error('Must use a reader RPC') } } } as Context
  return { context, rpc, connector: readerConnector(context, secret) }
}

function command(resource: string, operation: string, patch: Record<string, unknown> = {}, id?: string): StudyInput {
  return { command: { schemaVersion: 1, operationId: randomUUID(), resource, operation,
    expectedVersion: operation === 'create' ? 0 : 1, ...(id ? { target: { id } } : {}), patch } }
}

describe('reader MCP selectors', () => {
  it.each(READER_READS)('routes %s with the connector owner, ID and bounded query', async what => {
    const { context, rpc } = setup()
    const id = what === 'reader_books' ? undefined : what === 'reader_section' ? section : book
    const page = JSON.parse(await read(context, { what, id }))
    expect(page.what).toBe(what)
    expect(rpc).toHaveBeenCalledExactlyOnceWith('reader_connector_read', {
      p_owner: owner, p_connector_hash: hash, p_what: what, p_id: id ?? null, p_layer: what === 'reader_section' ? 'original' : null,
      p_offset: 0, p_limit: what === 'reader_marks' ? 3 : 20,
    })
    if (what !== 'reader_position') expect(page.nextCursor).toBeNull()
  })

  it('validates selector IDs, layers, limits and cursor ownership before SQL', async () => {
    const { context, rpc } = setup()
    await expect(read(context, { what: 'reader_books', id: book })).rejects.toThrow('Omit id')
    for (const what of READER_READS.slice(1)) await expect(read(context, { what, id: 'wrong' })).rejects.toThrow('reader UUID')
    await expect(read(context, { what: 'reader_section', id: section, layer: 'summary' })).rejects.toThrow('layer')
    await expect(read(context, { what: 'reader_book', id: book, layer: 'crash' })).rejects.toThrow('layer')
    await expect(read(context, { what: 'reader_book', id: book, limit: 51 })).rejects.toThrow('limit')
    await expect(read(context, { what: 'reader_marks', id: book, limit: 4 })).rejects.toThrow('limit')
    await expect(read(context, { what: 'reader_position', id: book, limit: 1 })).rejects.toThrow('Omit limit')
    await expect(read(context, { what: 'reader_section', id: section, cursor: `reader1:reader_section:${book}:original:1` })).rejects.toThrow('cursor')
    expect(rpc).not.toHaveBeenCalled()
  })

  it('binds the cursor to the selected layer and forwards the continuation offset', async () => {
    const { context, rpc } = setup()
    rpc.mockResolvedValueOnce({ data: { nextOffset: 9 }, error: null })
    const args = { what: 'reader_section', id: section, layer: 'explained' } as const
    const first = JSON.parse(await read(context, args))
    await expect(read(context, { ...args, layer: 'crash', cursor: first.nextCursor })).rejects.toThrow('cursor')
    await read(context, { ...args, cursor: first.nextCursor })
    expect(rpc).toHaveBeenLastCalledWith('reader_connector_read', expect.objectContaining({ p_offset: 9, p_layer: 'explained' }))
  })

  it('passes the reader handoff, cursor and authenticated owner to next', async () => {
    const { connector, rpc } = setup()
    const event = { kind: 'move', sectionId: section, layer: 'original' }
    rpc.mockResolvedValueOnce({ data: { event, cursor: '6', expiresAt: 'future' } as never, error: null })
    const signal = new AbortController().signal
    await expect(connector.next('wrong', '3', signal)).rejects.toThrow('handoff code')
    await expect(connector.next(code, '3e1', signal)).rejects.toThrow('cursor')
    expect(JSON.parse(await connector.next(code.toLowerCase(), '3', signal))).toEqual({ event, cursor: '6', expiresAt: 'future' })
    expect(rpc).toHaveBeenCalledExactlyOnceWith('reader_connector_command', {
      p_code: code, p_owner: owner, p_connector_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      p_command: { operation: 'next', cursor: '3' },
    })
    expect(READER_WAIT_MS).toBe(25_000)
    expect(READER_WINDOW_MINUTES).toBe(10)
  })

  it('returns the last idle cursor and aborts the poll when the client leaves', async () => {
    const { connector, rpc } = setup()
    rpc.mockResolvedValueOnce({ data: { event: null, cursor: '4' } as never, error: null })
    const abort = new AbortController()
    const polling = connector.next(code, '4', abort.signal)
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
    abort.abort()
    expect(JSON.parse(await polling)).toEqual({ event: null, cursor: '4' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})

describe('reader MCP commands', () => {
  const allowed = [
    command('reader_layers', 'set', { source_id: book, layer: 'explained', handoff: code,
      refs: cites, body: 'Math $x$', structure_version: 1 }, section),
    command('reader_layers', 'clear', { source_id: book, layer: 'crash' }, section),
    command('reader_figures', 'create', { source_id: book, spec: figures.valid[0], section_id: section }),
    command('reader_figures', 'update', { source_id: book, spec: figures.valid[1] }, record),
    command('reader_figures', 'delete', { source_id: book }, record),
    command('reader_checks', 'create', { source_id: book, section_id: section, questions: [] }),
    command('reader_plans', 'create', { source_id: book, goal: 'exam' }),
    command('reader_plans', 'update', { source_id: book, minutes: 12 }, record),
    command('reader_turns', 'claim', { handoff: code }, record),
    command('reader_turns', 'renew', { handoff: code, claimId: randomUUID(), generation: 1 }, record),
    command('reader_turns', 'reply', { handoff: code, claimId: randomUUID(), generation: 1,
      answer: '$Av=\\lambda v$', refs: cites, figure: figures.valid[0] }, record),
  ]

  it.each(allowed.map(input => [input.command.resource, input.command.operation, input] as const))(
    'dispatches %s %s with the original version and operation ID', async (resource, _operation, input) => {
      const { connector, rpc } = setup()
      const { handoff, ...patch } = input.command.patch!
      await connector.write(input)
      expect(rpc).toHaveBeenCalledExactlyOnceWith(resource === 'reader_turns' ? 'reader_connector_command' : 'reader_connector_write',
        expect.objectContaining({ p_code: handoff ?? null, p_owner: owner, p_command: { ...input.command, patch } }))
      const missingVersion = { ...input, command: { ...input.command, expectedVersion: undefined } }
      await expect(connector.write(missingVersion)).rejects.toThrow('expectedVersion')
      expect(rpc).toHaveBeenCalledTimes(1)
    },
  )

  it('rejects invalid refs, release-sensitive operations and oversized commands', async () => {
    const { connector, rpc } = setup()
    await expect(connector.write(command('reader_turns', 'ask', { handoff: code }, record))).rejects.toThrow('claim, renew or reply')
    await expect(connector.write(command('reader_marks', 'create', { source_id: book }))).rejects.toThrow('Unsupported reader')
    await expect(connector.write(command('reader_plans', 'delete', { source_id: book }, record))).rejects.toThrow('Unsupported reader')
    await expect(connector.write(command('reader_layers', 'clear', { source_id: book, layer: 'original' }, section))).rejects.toThrow('layer')
    await expect(connector.write(command('reader_layers', 'set', { source_id: book,
      handoff: code, layer: 'explained', refs: [{ kind: 'page', page: -1 }] }, section))).rejects.toThrow('refs[0]')
    await expect(connector.write(command('reader_plans', 'create', { source_id: book, blocks: 'a'.repeat(250_001) }))).rejects.toThrow('too large')
    await expect(connector.write(command('reader_turns', 'reply', { handoff: code, answer: 'x'.repeat(20001), refs: cites }, record))).rejects.toThrow('answer')
    expect(rpc).not.toHaveBeenCalled()
  })

  it.each(figures.valid)('accepts the renderer fixture $title on creation and in replies', async spec => {
    const { connector, rpc } = setup()
    await connector.write(command('reader_figures', 'create', { source_id: book, section_id: section, spec }))
    await connector.write(command('reader_turns', 'reply', { handoff: code, answer: 'An example.', refs: cites, figure: spec }, record))
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  const invalid = figures.invalid.map((spec, index) => ({ spec, field: figures.invalid_fields[index] }))
  it.each([...invalid, ...figures.invalid_semantics])('refuses the renderer fixture at $field', async ({ spec, field }) => {
    const { connector, rpc } = setup()
    await expect(connector.write(command('reader_figures', 'update', { source_id: book, spec }, record))).rejects.toThrow(`spec ${field}:`)
    await expect(connector.write(command('reader_turns', 'reply', { handoff: code, answer: 'An example.', refs: cites, figure: spec }, record))).rejects.toThrow(`figure ${field}:`)
    expect(rpc).not.toHaveBeenCalled()
  })
})
