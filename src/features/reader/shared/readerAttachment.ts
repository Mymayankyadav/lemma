import {MAX_SOURCE_FILE_BYTES} from '../../../pdf/validate';

const nativeFormats = [
  [/\.epub$/i, 'epub', 'application/epub+zip'],
  [/\.zip$/i, 'zip', 'application/zip'],
  [/\.(?:tar\.gz|tgz)$/i, 'tar.gz', 'application/gzip'],
  [/\.tex\.gz$/i, 'tex.gz', 'application/gzip'],
  [/\.(?:tex|latex|ltx)$/i, 'tex', 'text/x-tex'],
] as const;
const marker = '% Lemma Reader original v1 ';
const headerSize = 15; // PDF version line and binary marker written by the Reader import.
const streamEnd = '\nendstream\nendobj\n';

export const readerAttachmentFormat = (filename: string) => nativeFormats.find(([suffix]) => suffix.test(filename));

/** Reader import preserves its native file in the PDF-only Sources bucket. */
export async function readReaderAttachment(blob: Blob, filename: string, format: NonNullable<ReturnType<typeof readerAttachmentFormat>>) {
  const [, extension, mime] = format;
  const header = await blob.slice(headerSize, headerSize + 256).text();
  if (!header.startsWith(marker)) return null;
  const prefix = `${marker}${extension}\n1 0 obj\n<< /Type /EmbeddedFile /Subtype /${mime.replace('/', '#2F')} /Length `;
  const length = header.startsWith(prefix) && /^(\d{1,8}) >>\nstream\n/.exec(header.slice(prefix.length));
  if (!length) throw new Error('The saved Reader attachment could not be read.');
  const start = headerSize + prefix.length + length[0].length;
  const end = start + Number(length[1]);
  if (end <= start || end + streamEnd.length > blob.size || await blob.slice(end, end + streamEnd.length).text() !== streamEnd) {
    throw new Error('The saved Reader attachment could not be read.');
  }
  const content = blob.slice(start, end, mime);
  if (extension !== 'tex.gz') return new File([content], filename, {type: mime});

  const reader = content.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SOURCE_FILE_BYTES) throw new Error('The uncompressed document is larger than 50 MB.');
      chunks.push(new Uint8Array(value));
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return new File(chunks, filename.slice(0, -3), {type: 'text/x-tex'});
}
