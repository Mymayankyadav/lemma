import { Buffer } from 'node:buffer'
import type { Context } from './db.ts'
import { project, source } from './resolve.ts'
import { SOURCE_BUCKET, sourcePath } from './tools/source-upload.ts'
import { validPdfPageIndex } from './text.ts'
import { installPdfGeometry, PdfCanvasFactory } from './reader-pdf-canvas.ts'
import type { PdfCanvas } from './reader-pdf-canvas.ts'
import { pdfPng } from './reader-pdf-png.ts'
import { PdfAssets } from './reader-pdf-assets.ts'

type PdfBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: 'image/png'; data: string }
  | { type: 'resource'; resource: { uri: string; mimeType: 'application/pdf'; blob: string } }
const MAX_MEDIA_BYTES = 2 * 1024 * 1024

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
  let task
  try {
    installPdfGeometry()
    const { getDocument, AnnotationMode } = await import('npm:pdfjs-dist@6.4.299/legacy/build/pdf.mjs')
    task = getDocument({
      url: signed.data.signedUrl,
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
    const pdf = await task.promise
    if (last > pdf.numPages) throw Error('PDF page indexes exceed the stored document.')
    const blocks: PdfBlock[] = []
    const factory = pdf.canvasFactory as {
      create(width: number, height: number): { context: unknown; canvas: PdfCanvas }
      destroy(value: object): void
    }
    let remaining = MAX_MEDIA_BYTES
    for (let number = first; number <= last; number++) {
      blocks.push({ type: 'text', text: `${book.title} · PDF page ${number}` })
      try {
        const page = await pdf.getPage(number)
        const natural = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: Math.min(2, 1400 / Math.max(natural.width, natural.height)) })
        const canvas = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height))
        try {
          type RenderInput = Parameters<typeof page.render>[0]
          await page.render({
            canvas: canvas.canvas as unknown as RenderInput['canvas'],
            canvasContext: canvas.context as RenderInput['canvasContext'],
            viewport,
            annotationMode: AnnotationMode.DISABLE,
          }).promise
          const bytes = await pdfPng(canvas.canvas)
          if (bytes.byteLength > remaining) throw Error('Page image exceeds media budget.')
          remaining -= bytes.byteLength
          blocks.push({ type: 'image', mimeType: 'image/png', data: Buffer.from(bytes).toString('base64') })
        } finally {
          factory.destroy(canvas)
          page.cleanup()
        }
      } catch {
        // A page exceeding the raster limits or requiring unsupported content
        // can still be attached individually. Never send the entire book.
        const bytes = await pdf.extractPages([{ document: null, includePages: [number - 1] }])
        if (!bytes || bytes.byteLength > remaining) throw Error('Page exceeds media budget.')
        remaining -= bytes.byteLength
        blocks.push({
          type: 'text',
          text: `PDF page ${number} is attached as a PDF resource. If you cannot inspect it, ask the reader to attach a page image before citing it.`,
        })
        blocks.push({
          type: 'resource',
          resource: {
            uri: `lemma:reader/${book.id}/pdf/${number}`,
            mimeType: 'application/pdf',
            blob: Buffer.from(bytes).toString('base64'),
          },
        })
      }
    }
    return blocks
  } catch {
    throw Error('The PDF pages could not be rendered. Open the original in Lemma or attach the pages to the chat.')
  } finally {
    await task?.destroy().catch(() => undefined)
  }
}
