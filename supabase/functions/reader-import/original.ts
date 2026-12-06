import { pdfDocument, pdfHeaderBytes, pdfObjectEnd } from './pdf.ts';

export const readerOriginalFormats = {
  pdf: 'application/pdf', epub: 'application/epub+zip', zip: 'application/zip',
  'tar.gz': 'application/gzip', 'tex.gz': 'application/gzip', tex: 'text/x-tex',
} as const;
export type ReaderOriginalExtension = keyof typeof readerOriginalFormats;
type AttachmentExtension = Exclude<ReaderOriginalExtension, 'pdf'>;

const marker = '% Lemma Reader original v1 ';
const bucketMaxBytes = 50 * 1024 * 1024;
const streamEnd = '\nendstream' + pdfObjectEnd;
const streamPrefix = (extension: AttachmentExtension) =>
  `<< /Type /EmbeddedFile /Subtype /${readerOriginalFormats[extension].replace('/', '#2F')} /Length `;

export class SourceUploadTooLarge extends Error {
  constructor() { super('Choose a file no larger than 50 MB, including its PDF attachment cover.'); }
}

function nativeExtension(filename: string): AttachmentExtension | undefined {
  const name = filename.toLowerCase();
  if (/\.(latex|ltx)$/.test(name)) return 'tex';
  return (['epub', 'zip', 'tar.gz', 'tex.gz', 'tex'] as const).find(extension => name.endsWith(`.${extension}`));
}

/** Keep the existing PDF-only Sources bucket and its account backup format. */
export function sourcePdf(file: Blob, extension: ReaderOriginalExtension): Blob {
  if (file.size > bucketMaxBytes) throw new SourceUploadTooLarge();
  if (extension === 'pdf') return file;
  const name = `original.${extension}`;
  const cover = `BT /F1 15 Tf 52 710 Td (Original Reader upload) Tj 0 -26 Td (Open the ${name} attachment to retrieve the original file.) Tj ET\n`;
  const pdf = pdfDocument([
    [streamPrefix(extension) + `${file.size} >>\nstream\n`, file, '\nendstream'],
    [`<< /Type /Filespec /F (${name}) /UF (${name}) /EF << /F 1 0 R >> >>`],
    [`<< /Type /Catalog /Pages 4 0 R /Names << /EmbeddedFiles << /Names [(${name}) 2 0 R] >> >> >>`],
    ['<< /Type /Pages /Count 1 /Kids [5 0 R] >>'],
    ['<< /Type /Page /Parent 4 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>'],
    ['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
    [`<< /Length ${cover.length} >>\nstream\n${cover}endstream`],
  ], 3, marker + extension + '\n');
  if (pdf.size > bucketMaxBytes) throw new SourceUploadTooLarge();
  return pdf;
}

/** Read just the bounded, uncompressed attachment stream from the version of PDF we generated. */
export async function readerOriginal(file: Blob, filename: string): Promise<Blob> {
  const extension = nativeExtension(filename);
  if (!extension) return file;
  const header = await file.slice(pdfHeaderBytes, pdfHeaderBytes + 256).text();
  if (!header.startsWith(marker)) return file;
  const prefix = marker + extension + '\n1 0 obj\n' + streamPrefix(extension);
  const length = header.startsWith(prefix) && /^(\d{1,8}) >>\nstream\n/.exec(header.slice(prefix.length));
  if (length) {
    const start = pdfHeaderBytes + prefix.length + length[0].length;
    const end = start + Number(length[1]);
    if (end > start && end + streamEnd.length <= file.size &&
        await file.slice(end, end + streamEnd.length).text() === streamEnd) {
      return file.slice(start, end, readerOriginalFormats[extension]);
    }
  }
  throw new Error('The saved Reader attachment could not be read.');
}
