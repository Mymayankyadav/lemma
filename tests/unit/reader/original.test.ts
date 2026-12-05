// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readerOriginal, readerOriginalFormats, sourcePdf } from '../../../supabase/functions/reader-import/original';

describe('PDF source attachments', () => {
  it.each([
    ['epub', 'book.epub'], ['zip', 'two-files.zip'], ['tar.gz', 'book.tar.gz'], ['tex', 'article.tex'], ['tex.gz', 'article.tex'],
  ] as const)('preserves the %s original in a PDF that an independent reader can open', async (extension, fixture) => {
    const data = await readFile(`tests/fixtures/reader/${fixture}`);
    const bytes = extension === 'tex.gz' ? gzipSync(data) : data;
    const pdf = sourcePdf(new Blob([bytes]), extension);
    expect(pdf.type).toBe('application/pdf');
    const task = getDocument({ data: new Uint8Array(await pdf.arrayBuffer()) });
    try {
      const view = await task.promise;
      expect(view.numPages).toBe(1);
      const attachments = await view.getAttachments();
      const name = `original.${extension}`;
      expect(attachments?.get(name)?.filename).toBe(name);
      expect(Buffer.from(await view.getAttachmentContent(name) ?? []).equals(bytes)).toBe(true);
    } finally { await task.destroy(); }
    const reopened = await readerOriginal(pdf, extension === 'tex' ? 'study.latex' : `study.${extension}`);
    expect(reopened.type).toBe(readerOriginalFormats[extension]);
    expect(Buffer.from(await reopened.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it('leaves regular PDFs intact and rejects mismatched or truncated Reader attachments', async () => {
    const pdf = new Blob([await readFile('tests/fixtures/scanned-source.pdf')], { type: 'application/pdf' });
    expect(sourcePdf(pdf, 'pdf')).toBe(pdf);
    expect(await readerOriginal(pdf, 'legacy.tex')).toBe(pdf);
    const readerPdf = sourcePdf(new Blob(['A test original']), 'zip');
    await expect(readerOriginal(readerPdf, 'wrong.epub')).rejects.toThrow('attachment could not be read');
    await expect(readerOriginal(readerPdf.slice(0, 130, 'application/pdf'), 'truncated.zip')).rejects.toThrow('attachment could not be read');
  });

  it('fits a 50 MB native upload and bounds the stored PDF by the existing bucket limit', () => {
    const mb = new Blob([new Uint8Array(1_000_000)]);
    expect(sourcePdf(new Blob(Array(50).fill(mb)), 'zip').size).toBeLessThanOrEqual(50 * 1024 * 1024);
    const mib = new Blob([new Uint8Array(1024 * 1024)]);
    expect(() => sourcePdf(new Blob(Array(50).fill(mib)), 'zip')).toThrow('including its PDF attachment cover');
  });
});
