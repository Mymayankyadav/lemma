import type { IngestResult } from '../../pdf/parse'
import { isPdfFile, MAX_SOURCE_FILE_BYTES, textKind } from '../../pdf/validate'
import type { ReaderFormat } from './types'

export type ReaderSource = File | { format: 'pdf'; extracted: IngestResult }
export type FileKind = ReaderFormat | 'zip' | 'tar.gz'

export const READER_WORKER_MIN_BYTES = 256 * 1024

export function sourceKind(source: ReaderSource): FileKind {
  if ('extracted' in source) return 'pdf'
  const name = source.name.toLowerCase()
  const type = source.type.toLowerCase()
  if (name.endsWith('.epub') || type === 'application/epub+zip') return 'epub'
  if (name.endsWith('.tar.gz') || name.endsWith('.tgz')) return 'tar.gz'
  if (name.endsWith('.zip') || type === 'application/zip') return 'zip'
  if (isPdfFile(source)) return 'pdf'
  const kind = textKind(source)
  return kind === 'tex' ? 'latex' : kind === 'md' ? 'markdown' : 'unknown'
}

export function readerFormat(kind: FileKind): ReaderFormat {
  return kind === 'zip' || kind === 'tar.gz' ? 'latex' : kind
}

export function sourceSize(source: ReaderSource) {
  if (!('extracted' in source)) return source.size
  // Use UTF-16 size for the in-memory overload. Estimate without copying page text.
  const pages = source.extracted.pages.reduce(
    (size, page) => size + 2 * (page.body.length + page.label.length) + 8,
    0,
  )
  return source.extracted.outline.reduce((size, bookmark) => size + 2 * bookmark.title.length + 16, pages)
}

export function sizeWarning(source: ReaderSource, size = sourceSize(source)): string | undefined {
  if (size > MAX_SOURCE_FILE_BYTES) return 'Reader input exceeds 50 MB.'
  if (!size && !('extracted' in source)) return 'Reader input is empty.'
}
