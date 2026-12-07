import { setTimeout as delay } from 'node:timers/promises'
import { READER_WAIT_MS, readerCode, readerConnectorHash } from '../_shared/reader-connector.ts'
import type { Context } from './db.ts'
import { readerFigureSizeError, validateReaderFigure } from './reader-figure.ts'
import { readReader } from './reader-read.ts'
import { readerRefs, readerVersionedCommand, writeReaderData } from './reader-study.ts'
import type { StudyInput } from './tools/study.ts'

export type ReaderConnector = ReturnType<typeof readerConnector>

export function readerConnector(c: Context, secret: string, requestSignal?: AbortSignal) {
  let credential: Promise<string> | undefined
  const connectorHash = () => credential ??= readerConnectorHash(secret)

  async function request(code: string, command: Record<string, unknown>, signal?: AbortSignal) {
    if (signal?.aborted) throw signal.reason
    const hash = await connectorHash()
    if (signal?.aborted) throw signal.reason
    const call = c.db.rpc('reader_connector_command', {
      p_owner: c.userId, p_connector_hash: hash, p_code: code, p_command: command,
    })
    const { data, error } = await (signal && call.abortSignal ? call.abortSignal(signal) : call)
    if (error?.code === '23514' && error.message.includes('reader_figures_spec_check')) {
      throw readerFigureSizeError('figure')
    }
    if (error) throw Error(error.code === '42501' ? 'Reader handoff is unavailable. Check Read with Claude in Lemma.' : error.message)
    return data
  }

  return {
    async authorize() {
      const { data, error } = await c.db.rpc('reader_connector_access', { p_owner: c.userId, p_connector_hash: await connectorHash() })
      if (error || data !== true) throw Error('Reader is unavailable.')
    },

    async read(args: Parameters<typeof readReader>[1]) {
      return readReader(c, args, await connectorHash())
    },

    async next(id: unknown, cursor: string | undefined, toolSignal: AbortSignal) {
      const code = readerCode(id)
      if (cursor !== undefined && !/^(0|[1-9][0-9]{0,17})$/.test(cursor)) throw Error('Invalid reader_next cursor.')
      const signal = AbortSignal.any([toolSignal, AbortSignal.timeout(READER_WAIT_MS), ...(requestSignal ? [requestSignal] : [])])
      let idle = { event: null, cursor: cursor ?? '0' }
      try {
        while (!signal.aborted) {
          const found = await request(code, { operation: 'next', cursor: cursor ?? '0' }, signal)
          if (!signal.aborted && found?.event) return JSON.stringify(found)
          if (!signal.aborted && found) idle = found
          await delay(1500, undefined, { signal })
        }
      } catch (error) {
        if (!signal.aborted) throw error
      }
      return JSON.stringify(idle)
    },

    async write(input: StudyInput) {
      if (input.command.resource !== 'reader_turns') return writeReaderData(c, input, await connectorHash())
      const cmd = readerVersionedCommand(input)
      const { handoff, ...patch } = cmd.patch ?? {}
      const code = readerCode(handoff)
      if (!cmd.target) throw Error('Use target.id from reader_next.')
      if (!['claim', 'renew', 'reply'].includes(cmd.operation)) throw Error('Use claim, renew or reply for reader_turns.')
      if (cmd.operation === 'reply') {
        if (typeof patch.answer !== 'string' || !patch.answer.trim() || [...patch.answer].length > 20_000) {
          throw Error('answer must contain 1..20000 Markdown characters.')
        }
        readerRefs(patch.refs)
        if (patch.figure !== undefined && patch.figure !== null) patch.figure = validateReaderFigure(patch.figure, 'figure')
      }
      return request(code, { ...cmd, patch })
    },
  }
}
