// @vitest-environment node
import { Buffer } from 'node:buffer'
import { decodePdfPng } from '../../mcp/reader-pdf-png-fixture'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Context } from '../../../supabase/functions/mcp/db'

vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({ createClient: vi.fn() }))
// Resolve the Edge npm specifier to the same locked PDF.js package in Node.
// The real parser, page renderer, canvas implementation and PNG encoder run.
vi.mock('npm:pdfjs-dist@6.4.299/legacy/build/pdf.mjs', () => import('pdfjs-dist/legacy/build/pdf.mjs'))
import { readerPageImages } from '../../../supabase/functions/mcp/reader-pdf'
import { installPdfGeometry } from '../../../supabase/functions/mcp/reader-pdf-canvas'

const owner = '11111111-1111-4111-8111-111111111111'
const book = '22222222-2222-4222-8222-222222222222'
const project = '33333333-3333-4333-8333-333333333333'
const path = `${owner}/${book}.pdf`
const pageOne = '0 0 1 rg 5 5 30 40 re f'
const pageTwo = '1 0 0 rg 5 5 30 40 re f'
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources <<>> /Contents 5 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 140] /Resources <<>> /Contents 6 0 R >>',
  `<< /Length ${pageOne.length} >>\nstream\n${pageOne}\nendstream`,
  `<< /Length ${pageTwo.length} >>\nstream\n${pageTwo}\nendstream`,
]
function makePdf(parts: string[]) {
  let pdf = '%PDF-1.4\n'
  const offsets = parts.map((object, index) => {
    const position = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${String(position).padStart(10, '0')} 00000 n \n`
  })
  return Buffer.from(pdf + `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`)
}
const bytes = makePdf(objects)
const attachment = 'Unrelated private notes outside the requested PDF page.'
const blended = `1 0 0 rg 0 0 100 100 re f /Blend gs ${pageOne}`
const embeddedPdf = (mode: string) => makePdf([
  '<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(separate.txt) 8 0 R] >> >> >>',
  objects[1],
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /ExtGState << /Blend 7 0 R >> >> /Contents 5 0 R >>',
  objects[3],
  `<< /Length ${blended.length} >>\nstream\n${blended}\nendstream`,
  objects[5],
  `<< /Type /ExtGState /BM /${mode} >>`,
  '<< /Type /Filespec /F (separate.txt) /EF << /F 9 0 R >> >>',
  `<< /Type /EmbeddedFile /Length ${attachment.length} >>\nstream\n${attachment}\nendstream`,
])
const embeddedBytes = embeddedPdf('Saturation')
const hueBytes = embeddedPdf('Hue')
const server = createServer((request, response) => {
  const body = request.url === '/embedded' ? embeddedBytes : request.url === '/hue' ? hueBytes : bytes
  response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': body.length })
  response.end(body)
})
beforeAll(() => new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)))
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))

function setup(pageCount: number | null, storedPath = path, endpoint = '/private') {
  const signed = vi.fn(async (asset: string, lifetime: number) => {
    expect(asset).toBe(path)
    expect(lifetime).toBe(60)
    return { data: { signedUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}${endpoint}` }, error: null }
  })
  const db: Context['db'] = {
    from(table) {
      const query = {
        select: () => query, order: () => query, neq: () => query,
        eq: (field: string, value: unknown) => {
          if (field === 'user_id') expect(value).toBe(owner)
          return query
        },
        range: () => ({ data: [{ id: project, slug: 'algebra', title: 'Algebra', status: 'active' }], error: null }),
        limit: () => {
          expect(table).toBe('sources')
          return { data: [{ id: book, short: 'matrix', title: 'Matrices', storage_path: storedPath, page_count: pageCount }], error: null }
        },
      }
      return query
    },
    storage: { from(bucket) { expect(bucket).toBe('sources'); return { createSignedUrl: signed } } },
  }
  return { context: { userId: owner, db }, signed }
}

it.each([1, 0, null])('renders a physical PDF page when the transcription count is %s', async count => {
  const { context, signed } = setup(count)
  const blocks = await readerPageImages(context, { project: 'algebra', source: 'matrix', from: '2', pdf: true })
  expect(signed).toHaveBeenCalledTimes(1)
  expect(blocks[0]).toEqual({ type: 'text', text: 'Matrices · PDF page 2' })
  const visual = blocks[1]
  expect(visual.type).toBe('image')
  if (visual.type !== 'image') throw Error('Expected a rendered physical page')
  const png = Buffer.from(visual.data, 'base64')
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([240, 280])
  expect(JSON.stringify(blocks)).not.toContain('/private')
})

it('uses the stored PDF page count to reject a physical page that does not exist', async () => {
  const { context, signed } = setup(99)
  await expect(readerPageImages(context, { project: 'algebra', source: 'matrix', from: '3', pdf: true }))
    .rejects.toThrow('PDF page indexes exceed the stored document (2 pages).')
  expect(signed).toHaveBeenCalledTimes(1)
})

it('still refuses a storage path outside the authenticated owner before signing', async () => {
  const { context, signed } = setup(2, `another-owner/${book}.pdf`)
  await expect(readerPageImages(context, { project: 'algebra', source: 'matrix', from: '2', pdf: true }))
    .rejects.toThrow('Those page images are unavailable in the stored PDF.')
  expect(signed).not.toHaveBeenCalled()
})

it('refuses an unsupported page without returning an unrelated embedded attachment', async () => {
  installPdfGeometry()
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({ data: Uint8Array.from(embeddedBytes), verbosity: 0 })
  try {
    const document = await task.promise
    expect((await document.getAttachments())?.has('separate.txt')).toBe(true)
    expect(Buffer.from(await document.getAttachmentContent('separate.txt')).toString()).toBe(attachment)
  } finally { await task.destroy() }
  const { context, signed } = setup(2, path, '/embedded')
  await expect(readerPageImages(context, { project: 'algebra', source: 'matrix', from: '1', pdf: true }))
    .rejects.toThrow('The PDF pages could not be rendered. Open the original in Lemma or attach the pages to the chat.')
  expect(signed).toHaveBeenCalledTimes(1)
})

it('renders a Hue-blended page as pixels without returning embedded files', async () => {
  const { context } = setup(2, path, '/hue')
  const blocks = await readerPageImages(context, { project: 'algebra', source: 'matrix', from: '1', pdf: true })
  expect(blocks).toHaveLength(2)
  expect(blocks[0]).toEqual({ type: 'text', text: 'Matrices · PDF page 1' })
  const visual = blocks[1]
  if (visual.type !== 'image') throw Error('Expected a rendered page')
  expect(visual.mimeType).toBe('image/png')
  const png = await decodePdfPng(visual.data)
  expect([png.width, png.height]).toEqual([200, 200])
  // Blue hue with the red backdrop's saturation and luminosity, clipped to sRGB.
  expect(png.pixel(20, 160)).toEqual([54, 54, 255, 255])
  expect(png.pixel(150, 160)).toEqual([255, 0, 0, 255])
  expect(Buffer.from(visual.data, 'base64').includes(Buffer.from(attachment))).toBe(false)
  expect(JSON.stringify(blocks)).not.toContain('separate.txt')
})
