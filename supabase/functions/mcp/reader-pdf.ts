import { Buffer } from 'node:buffer'
import * as workerModule from '../_shared/vendor/pdfjs-6.4.299/pdf.worker.min.mjs'
import { readBoundedBytes } from '../_shared/money/edge-input.ts'
import type { Context } from './db.ts'
import { project, source } from './resolve.ts'
import { MAX_SOURCE_BYTES, SOURCE_BUCKET, sourcePath } from './tools/source-upload.ts'
import { validPdfPageIndex } from './text.ts'
import { installPdfGeometry, PdfCanvasFactory } from './reader-pdf-canvas.ts'
import { pdfPng } from './reader-pdf-png.ts'
import { PdfAssets } from './reader-pdf-assets.ts'

type PdfBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: 'image/png'; data: string }

// The minified runtime omits the upstream declarations. Describe the page
// operations this reader uses with its Edge canvas.
type PdfViewport = { width: number; height: number }
type PdfCanvasEntry = ReturnType<PdfCanvasFactory['create']>
interface PdfPage {
  getViewport(options: { scale: number }): PdfViewport
  render(options: {
    canvas: PdfCanvasEntry['canvas']
    canvasContext: PdfCanvasEntry['context']
    viewport: PdfViewport
    annotationMode: number
  }): { promise: Promise<void> }
  cleanup(): void
}

const MAX_MEDIA_BYTES = 2 * 1024 * 1024
const PDF_RANGE_BYTES = 65_536

class PdfPageBoundsError extends Error {}

async function storagePdfBytes(url: string, begin: number, end: number, signal: AbortSignal, total?: number) {
  const response = await fetch(url, {
    headers: { Range: `bytes=${begin}-${end - 1}`, 'Accept-Encoding': 'identity' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  })
  // Deno's HTTP chunks can be views into larger buffers. PDF.js's URL
  // reader takes the whole backing buffer, so supply only the actual bytes.
  if (total === undefined && response.status === 200) {
    const length = response.headers.get('Content-Length')
    const limit = length === null ? MAX_SOURCE_BYTES : Number(length)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SOURCE_BYTES) {
      await response.body?.cancel()
      throw Error('The stored PDF response has invalid byte bounds.')
    }
    const bytes = await readBoundedBytes(response.body, limit)
    if (bytes.length === 0 || (length !== null && bytes.length !== limit)) throw Error('The stored PDF response ended early.')
    return { bytes, size: bytes.length }
  }

  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')
  const size = Number(range?.[3])
  const last = Number(range?.[2])
  if (response.status !== 206 || Number(range?.[1]) !== begin || !Number.isSafeInteger(size) ||
      size <= begin || size > MAX_SOURCE_BYTES || last !== Math.min(end, size) - 1 ||
      (total !== undefined && size !== total)) {
    await response.body?.cancel()
    throw Error('The stored PDF response has invalid byte bounds.')
  }
  const length = last - begin + 1
  const bytes = await readBoundedBytes(response.body, length)
  if (bytes.length !== length) throw Error('The stored PDF response ended early.')
  return { bytes, size }
}

export async function readerPageImages(
  c: Context,
  input: {
    project?: string
    source?: string
    from: string
    to?: string
    pdf?: boolean
  },
): Promise<PdfBlock[]> {
  if (!input.project || !input.source || !input.pdf)
    throw Error('For page images, specify project, source and pdf:true.')
  const to = input.to ?? input.from
  if (![input.from, to].every(validPdfPageIndex)) throw Error('Use positive physical PDF page indexes for images.')
  const first = Number(input.from),
    last = Number(to)
  if (last < first || last > first + 1) throw Error('Read one or two consecutive PDF page images at a time.')
  const book = await source(c, await project(c, input.project), input.source)
  if (book.storage_path !== sourcePath(c.userId, book.id)) {
    throw Error('Those page images are unavailable in the stored PDF.')
  }
  // page_count may describe a partial transcription or a logical source index.
  // Validate physical bounds against the stored PDF's numPages below.

  // Use Storage range requests for the owner-checked original. The short-lived
  // signed URL stays inside the Edge function and never appears in tool output.
  const storage = c.db.storage?.from(SOURCE_BUCKET) as
    | {
        createSignedUrl(
          path: string,
          seconds: number,
        ): Promise<{ data: { signedUrl: string } | null; error: unknown }>
      }
    | undefined
  const signed = await storage?.createSignedUrl(book.storage_path, 60)
  if (!signed?.data || signed.error) throw Error('The original PDF is unavailable.')
  const { signedUrl } = signed.data
  const download = new AbortController()
  const rangeFailure = Promise.withResolvers<never>()
  const readOrFail = <T>(value: Promise<T>) => Promise.race([value, rangeFailure.promise])
  let task
  try {
    installPdfGeometry()
    const { getDocument, AnnotationMode, PDFDataRangeTransport } = await import('../_shared/vendor/pdfjs-6.4.299/pdf.min.mjs')
    // Include only the runtime worker in the Edge bundle and run it in-thread.
    ;(globalThis as typeof globalThis & { pdfjsWorker: typeof workerModule }).pdfjsWorker = workerModule
    const initial = await storagePdfBytes(signedUrl, 0, PDF_RANGE_BYTES, download.signal)
    class StoragePdfRange extends PDFDataRangeTransport {
      override requestDataRange(begin: number, end: number) {
        void storagePdfBytes(signedUrl, begin, end, download.signal, initial.size).then(({ bytes }) => {
          if (!download.signal.aborted) this.onDataRange(begin, bytes)
        }).catch(rangeFailure.reject)
      }
    }
    const documentBytes = initial.bytes.length === initial.size
      ? { data: initial.bytes }
      : { range: new StoragePdfRange(initial.size, initial.bytes, true) }
    task = getDocument({
      ...documentBytes,
      rangeChunkSize: PDF_RANGE_BYTES,
      disableStream: true,
      disableAutoFetch: true,
      disableFontFace: true,
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      CanvasFactory: PdfCanvasFactory,
      BinaryDataFactory: PdfAssets,
      useWorkerFetch: false,
      maxImageSize: 4_000_000,
      canvasMaxAreaInBytes: 16_000_000,
      enableXfa: false,
      stopAtErrors: true,
      verbosity: 0,
    })
    const pdf = await readOrFail(task.promise)
    if (last > pdf.numPages) throw new PdfPageBoundsError(`PDF page indexes exceed the stored document (${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'}).`)
    const blocks: PdfBlock[] = []
    const factory = pdf.canvasFactory as PdfCanvasFactory
    let remaining = MAX_MEDIA_BYTES
    for (let number = first; number <= last; number++) {
      blocks.push({ type: 'text', text: `${book.title} · PDF page ${number}` })
      const page = await readOrFail<PdfPage>(pdf.getPage(number))
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(2, 1400 / Math.max(natural.width, natural.height)) })
      const canvas = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height))
      try {
        await readOrFail(page.render({
          canvas: canvas.canvas,
          canvasContext: canvas.context,
          viewport,
          // Match the Reader's display intent, including visible static annotations.
          annotationMode: AnnotationMode.ENABLE,
        }).promise)
        const bytes = await pdfPng(canvas.canvas)
        if (bytes.byteLength > remaining) throw Error('Page image exceeds media budget.')
        remaining -= bytes.byteLength
        blocks.push({ type: 'image', mimeType: 'image/png', data: Buffer.from(bytes).toString('base64') })
      } finally {
        factory.destroy(canvas)
        page.cleanup()
      }
    }
    return blocks
  } catch (error) {
    if (error instanceof PdfPageBoundsError) throw error
    // PDF.js extraction can copy unrelated embedded files into a single-page
    // PDF. Refuse failed rasterization without returning any original bytes.
    throw Error('The PDF pages could not be rendered. Open the original in Lemma or attach the pages to the chat.')
  } finally {
    download.abort()
    await task?.destroy().catch(() => undefined)
  }
}
