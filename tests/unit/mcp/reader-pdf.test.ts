// @vitest-environment node
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Context } from '../../../supabase/functions/mcp/db'

vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({ createClient: vi.fn() }))
// Resolve the Edge npm specifier to the same locked PDF.js package in Node.
// The real parser, page renderer, canvas implementation and PNG encoder run.
vi.mock('npm:pdfjs-dist@6.4.299/legacy/build/pdf.mjs', () => import('pdfjs-dist/legacy/build/pdf.mjs'))
import { readerPageImages } from '../../../supabase/functions/mcp/reader-pdf'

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
let pdf = '%PDF-1.4\n'
const offsets = objects.map((object, index) => {
  const position = pdf.length
  pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  return `${String(position).padStart(10, '0')} 00000 n \n`
})
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
const bytes = Buffer.from(pdf)
const server = createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': bytes.length })
  response.end(bytes)
})
beforeAll(() => new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)))
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))

function setup(pageCount: number | null, storedPath = path) {
  const signed = vi.fn(async (asset: string, lifetime: number) => {
    expect(asset).toBe(path)
    expect(lifetime).toBe(60)
    return { data: { signedUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/private` }, error: null }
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
    .rejects.toThrow('The PDF pages could not be rendered.')
  expect(signed).toHaveBeenCalledTimes(1)
})

it('still refuses a storage path outside the authenticated owner before signing', async () => {
  const { context, signed } = setup(2, `another-owner/${book}.pdf`)
  await expect(readerPageImages(context, { project: 'algebra', source: 'matrix', from: '2', pdf: true }))
    .rejects.toThrow('Those page images are unavailable in the stored PDF.')
  expect(signed).not.toHaveBeenCalled()
})
