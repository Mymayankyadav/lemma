import { isReaderId } from '../_shared/reader-connector.ts'
import type { Context } from './db.ts'

export const READER_READS = ['reader_books', 'reader_book', 'reader_section', 'reader_marks', 'reader_position'] as const
type ReaderRead = typeof READER_READS[number]
const MAX_OFFSET = 1_000_000

export function isReaderRead(what: string): what is ReaderRead {
  return (READER_READS as readonly string[]).includes(what)
}

export async function readReader(c: Context, args: {
  what: ReaderRead; id?: string; layer?: string; limit?: number; cursor?: string
}, connectorHash: string): Promise<string> {
  const { what, cursor } = args
  const id = args.id?.toLowerCase() ?? null
  if (what === 'reader_books' ? id !== null : !isReaderId(id)) {
    throw Error(what === 'reader_books' ? 'Omit id for reader_books.' : 'id must be a reader UUID.')
  }
  const layer = what === 'reader_section' ? args.layer ?? 'original' : null
  if ((args.layer !== undefined && layer === null) || (layer && !['original', 'explained', 'crash'].includes(layer))) {
    throw Error('layer must be original, explained or crash and is used with reader_section.')
  }
  const max = what === 'reader_marks' ? 3 : 50
  const limit = args.limit ?? Math.min(max, 20)
  if (!Number.isInteger(limit) || limit < 1 || limit > max) throw Error(`limit must be 1..${max}.`)
  if ((what === 'reader_position' || what === 'reader_section') && args.limit !== undefined) {
    throw Error(`Omit limit for ${what}.`)
  }

  const prefix = `reader1:${what}:${id ?? ''}:${layer ?? ''}:`
  const suffix = cursor?.slice(prefix.length)
  if (cursor !== undefined && (!cursor.startsWith(prefix) || !/^(0|[1-9][0-9]{0,6})$/.test(suffix!) ||
    Number(suffix) > MAX_OFFSET || what === 'reader_position')) throw Error('Invalid reader cursor or filters.')

  const { data, error } = await c.db.rpc('reader_connector_read', {
    p_owner: c.userId, p_connector_hash: connectorHash, p_what: what, p_id: id, p_layer: layer,
    p_offset: Number(suffix ?? 0), p_limit: limit,
  })
  if (error) throw Error(error.code === '42501' ? 'Reader is unavailable.' : error.message)
  const { nextOffset, ...result } = data
  return JSON.stringify({ what, ...result, ...(what === 'reader_position' ? {} : {
    nextCursor: nextOffset == null ? null : prefix + nextOffset,
  }) })
}
