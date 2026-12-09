import { isReaderId, readerCode, READER_DATA_OPERATIONS } from '../_shared/reader-connector.ts'
import type { Context } from './db.ts'
import { readerFigureSizeError, validateReaderFigure } from './reader-figure.ts'
import type { StudyInput } from './tools/study.ts'

const MAX_COMMAND_BYTES = 250_000

export function readerVersionedCommand(input: StudyInput) {
  const cmd = input.command
  if (cmd.schemaVersion !== 1 || !isReaderId(cmd.operationId)) throw Error('Use schemaVersion 1 and a UUID operationId.')
  if (typeof cmd.expectedVersion !== 'number' || !Number.isInteger(cmd.expectedVersion) ||
    cmd.expectedVersion < 0 || cmd.expectedVersion > 2_147_483_647) throw Error('expectedVersion is required.')
  if (cmd.target && !isReaderId(cmd.target.id)) throw Error('target.id must be a reader UUID.')
  if (new TextEncoder().encode(JSON.stringify(cmd)).length > MAX_COMMAND_BYTES) throw Error('Reader command is too large.')
  return cmd
}

export function readerRefs(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) throw Error('refs must contain 1..50 page or section citations.')
  for (const [index, ref] of value.entries()) {
    const field = `refs[${index}]`
    if (!ref || typeof ref !== 'object' || Array.isArray(ref) || Object.keys(ref).length !== 2) throw Error(`${field} must cite a page or section.`)
    if (ref.kind === 'page' && Number.isSafeInteger(ref.page) && ref.page > 0 && ref.page <= 100_000) continue
    if (ref.kind === 'section' && isReaderId(ref.section_id)) continue
    throw Error(`${field} must use {kind:"page",page} or {kind:"section",section_id}.`)
  }
  return value
}

export async function writeReaderData(c: Context, input: StudyInput, connectorHash: string): Promise<unknown> {
  const cmd = readerVersionedCommand(input)
  const operations = Object.hasOwn(READER_DATA_OPERATIONS, cmd.resource)
    ? READER_DATA_OPERATIONS[cmd.resource as keyof typeof READER_DATA_OPERATIONS] as readonly string[] : []
  if (!operations.includes(cmd.operation)) throw Error('Unsupported reader resource or operation. See get(what=resources).')
  const { handoff, ...patch } = cmd.patch ?? {}
  if (!isReaderId(patch.source_id)) throw Error('source_id must be the book UUID.')
  if (cmd.operation !== 'create' && !cmd.target) throw Error('target.id is required for this reader operation.')
  if (cmd.resource === 'reader_layers') {
    if (!['explained', 'crash'].includes(String(patch.layer))) throw Error('layer must be explained or crash.')
    if (cmd.operation === 'set') {
      readerRefs(patch.refs)
      if (typeof patch.structure_version !== 'number' || !Number.isInteger(patch.structure_version) || patch.structure_version < 1) {
        throw Error('structure_version must be the version from reader_book.')
      }
      if (typeof patch.body !== 'string' || [...patch.body].length > 40_000) throw Error('body must contain at most 40000 Markdown characters.')
      if (handoff === undefined) throw Error('A Claude layer requires the reader handoff code.')
    }
  }
  if (cmd.resource === 'reader_figures' && (cmd.operation === 'create' || Object.hasOwn(patch, 'spec'))) {
    patch.spec = validateReaderFigure(patch.spec, 'spec')
  }
  const { data, error } = await c.db.rpc('reader_connector_write', {
    p_owner: c.userId, p_source: input.client ?? 'claude', p_connector_hash: connectorHash,
    p_code: handoff === undefined ? null : readerCode(handoff), p_command: { ...cmd, patch },
  })
  if (error?.code === '23514' && error.message.includes('reader_figures_spec_check')) {
    throw readerFigureSizeError('spec')
  }
  if (error?.code === '23514' && error.message.includes('reader_checks_questions_check')) {
    throw Error('Invalid questions. Use 1–10 distinct question IDs, a prompt, explanation and anchor for each, and 2–8 distinct options. Choice answers must match the options.')
  }
  if (error) throw Error(error.code === '42501' ? 'Reader or handoff is unavailable.' : error.message)
  return data
}
