import type { EpubMarkup, ReadEpubMarkup } from './epub-markup'
import { parseReaderSource } from './parse'
import type { FromReaderWorker, ToReaderWorker } from './worker-messages'

const worker = self as unknown as Worker

let completeMarkup: ((result: EpubMarkup) => void) | undefined
const readMarkup: ReadEpubMarkup = (kind, source, marker) =>
  new Promise((resolve) => {
    const message: FromReaderWorker = { type: 'markup', kind, source, marker }
    completeMarkup = resolve
    worker.postMessage(message)
  })

worker.onmessage = (event: MessageEvent<ToReaderWorker>) => {
  const message = event.data
  if (message.type === 'markup') {
    const complete = completeMarkup
    completeMarkup = undefined
    complete?.(message.result)
    return
  }

  if (message.type !== 'parse') return
  void parseReaderSource(message.source, readMarkup)
    .then((document) => {
      const result: FromReaderWorker = { type: 'document', document }
      const buffers = Object.values(document.assets).map((asset) => asset.bytes.buffer)
      worker.postMessage(result, buffers)
    })
    .catch(() => worker.postMessage({ type: 'error' } satisfies FromReaderWorker))
}
