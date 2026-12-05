import { afterEach, expect, it, vi } from 'vitest'
import { parseReaderDocument, READER_WORKER_MIN_BYTES } from '../../../src/reader/doc'
import type { ReaderDocument } from '../../../src/reader/doc'
import type { FromReaderWorker, ToReaderWorker } from '../../../src/reader/doc/worker-messages'

class ReaderWorker {
  static workers: ReaderWorker[] = []
  onmessage?: (event: MessageEvent<FromReaderWorker>) => void
  onerror?: () => void
  onmessageerror?: () => void
  postMessage = vi.fn<(message: ToReaderWorker) => void>()
  terminate = vi.fn()

  constructor() {
    ReaderWorker.workers.push(this)
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  ReaderWorker.workers = []
})

it('offloads large text and even compact archives, and terminates after returning a result', async () => {
  vi.stubGlobal('Worker', ReaderWorker)
  const small = await parseReaderDocument(new File(['# Local'], 'local.md'))
  expect(small.sections[0].title).toBe('Local')
  expect(ReaderWorker.workers).toHaveLength(0)

  const archive = new File(['PK'], 'small.epub')
  const large = new File(['x'.repeat(READER_WORKER_MIN_BYTES)], 'large.md')
  const pending = [parseReaderDocument(archive), parseReaderDocument(large)]
  expect(ReaderWorker.workers).toHaveLength(2)

  const results: ReaderDocument[] = []
  ReaderWorker.workers.forEach((worker, i) => {
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'parse', source: i === 0 ? archive : large })
    const document = { ...small, format: i === 0 ? ('epub' as const) : ('markdown' as const) }
    results.push(document)
    worker.onmessage?.(new MessageEvent('message', { data: { type: 'document', document } }))
    expect(worker.terminate).toHaveBeenCalledOnce()
  })
  await expect(Promise.all(pending)).resolves.toEqual(results)
})

it('returns a warning and terminates when the worker fails', async () => {
  vi.stubGlobal('Worker', ReaderWorker)
  const result = parseReaderDocument(new File(['zip'], 'small.zip'))
  const [worker] = ReaderWorker.workers
  worker.onerror?.()
  await expect(result).resolves.toMatchObject({
    format: 'latex',
    sections: [],
    warnings: ['Could not read the document in the Reader worker.'],
  })
  expect(worker.terminate).toHaveBeenCalledOnce()
})
