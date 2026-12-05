type PdfPart = string | Blob;

const version = '%PDF-1.4\n';
const binaryMarker = new Uint8Array([37, 226, 227, 207, 211, 10]);
export const pdfHeaderBytes = version.length + binaryMarker.byteLength;
export const pdfObjectEnd = '\nendobj\n';

/** Assemble numbered objects and their byte offsets. PDF syntax supplied here is ASCII. */
export function pdfDocument(objects: readonly (readonly PdfPart[])[], catalog: number, comment = ''): Blob {
  const parts: BlobPart[] = [version, binaryMarker, comment];
  const offsets: number[] = [];
  let size = pdfHeaderBytes + comment.length;
  function append(part: PdfPart) {
    parts.push(part);
    size += typeof part === 'string' ? part.length : part.size;
  }
  for (const [index, object] of objects.entries()) {
    offsets.push(size);
    append(`${index + 1} 0 obj\n`);
    for (const part of object) append(part);
    append(pdfObjectEnd);
  }
  const xref = size;
  append(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
