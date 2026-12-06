import type { EpubMarkup } from './epub-markup'
import type { ReaderSource } from './source'
import type { ReaderDocument } from './types'

export type ToReaderWorker = { type: 'parse'; source: ReaderSource } | { type: 'markup'; result: EpubMarkup }
export type FromReaderWorker =
  | { type: 'markup'; kind: 'xml' | 'html'; source: string; marker: string }
  | { type: 'document'; document: ReaderDocument }
  | { type: 'error' }
