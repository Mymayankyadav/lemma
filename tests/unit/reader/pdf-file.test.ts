// @vitest-environment node
import { readFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { parseReaderDocument } from '../../../src/reader/doc'

// The application imports its PDF.js worker via Vite's URL loader. Give the
// same worker's file URL to PDF.js when running under Node.
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
  default: new URL('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href,
}))

it('structures an actual PDF file and returns a warning for corrupted PDFs', async () => {
  const bytes = await readFile('tests/fixtures/sample.pdf')
  const doc = await parseReaderDocument(new File([bytes], 'sample.pdf', { type: 'application/pdf' }))
  expect(doc.format).toBe('pdf')
  expect(doc.sections).toContainEqual(expect.objectContaining({ title: 'Compactness', pageFrom: 2, pageTo: 3 }))
  expect(doc.warnings).toEqual([])

  const brokenInputs = [
    bytes.subarray(0, 35),
    bytes.subarray(0, 190),
    new Uint8Array([0, 137, 29, 231, 255, 9, 71, 137]),
  ]
  for (const broken of brokenInputs) {
    const result = await parseReaderDocument(new File([new Uint8Array(broken)], 'damaged.pdf'))
    expect(result.format).toBe('pdf')
    expect(result.warnings).not.toHaveLength(0)
  }
})
