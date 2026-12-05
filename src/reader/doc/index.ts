import type { IngestResult } from '../../pdf/parse'
import { DocumentBuilder } from './document'
import { readerFormat, READER_WORKER_MIN_BYTES, sizeWarning, sourceKind, sourceSize } from './source'
import type { ReaderSource } from './source'
import type { ReaderDocument } from './types'
import type { FromReaderWorker, ToReaderWorker } from './worker-messages'

export { MAX_READER_BLOCKS, MAX_READER_SECTIONS, CRASH_TIME_FACTOR, EXPLAINED_TIME_FACTOR } from './document'
export { MAX_SOURCE_FILE_BYTES } from '../../pdf/validate'
export { READER_WORKER_MIN_BYTES } from './source'
export type {
  BlockContent,
  EquationRow,
  ReaderAsset,
  ReaderBlock,
  ReaderDocument,
  ReaderFormat,
  ReaderInline,
  ReaderLocation,
  ReaderSection,
  ReaderSectionKind,
  TheoremKind,
} from './types'

function failed(source: ReaderSource, reason: string) {
  const builder = new DocumentBuilder(readerFormat(sourceKind(source)))
  builder.warn(reason)
  return builder.finish()
}

async function markup(kind: 'xml' | 'html', source: string, marker: string) {
  const { readEpubMarkup } = await import('./epub-dom')
  return readEpubMarkup(kind, source, marker)
}

function inWorker(source: ReaderSource): Promise<ReaderDocument> {
  return new Promise((resolve) => {
    let worker: Worker | undefined
    let finished = false
    const finish = (result: ReaderDocument) => {
      if (finished) return
      finished = true
      worker?.terminate()
      resolve(result)
    }
    const error = () => finish(failed(source, 'Could not read the document in the Reader worker.'))
    try {
      worker = new Worker(new URL('./document.worker.ts', import.meta.url), { type: 'module' })
      worker.onerror = error
      worker.onmessageerror = error
      worker.onmessage = (event: MessageEvent<FromReaderWorker>) => {
        const message = event.data
        if (message.type === 'document') finish(message.document)
        else if (message.type === 'error') error()
        else if (message.type === 'markup') {
          void markup(message.kind, message.source, message.marker)
            .then((result) => {
              if (!finished) worker?.postMessage({ type: 'markup', result } satisfies ToReaderWorker)
            })
            .catch(error)
        }
      }
      worker.postMessage({ type: 'parse', source } satisfies ToReaderWorker)
    } catch {
      error()
    }
  })
}

async function read(source: ReaderSource) {
  const size = sourceSize(source)
  const warning = sizeWarning(source, size)
  if (warning) return failed(source, warning)
  const kind = sourceKind(source)
  // A compact archive can expand into a large book. Send all archives to the worker.
  const offload =
    kind === 'zip' || kind === 'tar.gz' || kind === 'epub' || kind === 'pdf' || size >= READER_WORKER_MIN_BYTES
  if (offload && typeof window !== 'undefined' && typeof Worker !== 'undefined') return inWorker(source)
  const { parseReaderSource } = await import('./parse')
  return parseReaderSource(source, markup)
}

/** Build a structured book from a local PDF, LaTeX source or archive, EPUB, or Markdown file. */
export function parseReaderDocument(file: File): Promise<ReaderDocument> {
  return read(file)
}

/** Structure pages and outline already extracted by the application's PDF ingest. */
export function parseReaderPdf(extracted: IngestResult): Promise<ReaderDocument> {
  return read({ format: 'pdf', extracted })
}
