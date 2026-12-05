import { fittedImageSize } from '../../../ui/v7/ink/images';

interface PhotoPage { image: Blob; width: number; height: number; name: string }

async function photoPage(file: File): Promise<PhotoPage> {
  const photo = await createImageBitmap(file).catch(() => { throw new Error(`Could not read ${file.name} as a photo.`); });
  try {
    const { width, height } = fittedImageSize(photo.width, photo.height, 2400);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the photo pages.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(photo, 0, 0, width, height);
    const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error(`Could not prepare ${file.name}.`)), 'image/jpeg', .9));
    return { image, width, height, name: file.name.replace(/\.[^.]*$/, '') + '.jpg' };
  } finally { photo.close(); }
}

/** A standard image-only PDF retains each selected page for the existing Sources upload and viewer. */
export async function photoPdf(files: readonly File[]) {
  const pages: PhotoPage[] = [];
  for (const file of files) pages.push(await photoPage(file));

  const marker = new Uint8Array([37, 226, 227, 207, 211, 10]);
  const chunks: BlobPart[] = ['%PDF-1.4\n', marker];
  const offsets = [0];
  let size = 9 + marker.byteLength;
  function append(part: string | Blob) {
    chunks.push(part);
    // Every literal and interpolated value in the PDF syntax is ASCII.
    size += typeof part === 'string' ? part.length : part.size;
  }
  function object(id: number, ...parts: (string | Blob)[]) {
    offsets[id] = size;
    append(`${id} 0 obj\n`);
    for (const part of parts) append(part);
    append('\nendobj\n');
  }

  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, index) => `${3 + index * 3} 0 R`).join(' ');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
  pages.forEach(({ image, width, height }, index) => {
    const pageId = 3 + index * 3, contentId = pageId + 1, imageId = pageId + 2;
    const landscape = width > height;
    const pageWidth = landscape ? 792 : 612, pageHeight = landscape ? 612 : 792;
    const scale = Math.min(pageWidth / width, pageHeight / height);
    const w = width * scale, h = height * scale;
    const matrix = [w, 0, 0, h, (pageWidth - w) / 2, (pageHeight - h) / 2].map(value => value.toFixed(2)).join(' ');
    const drawing = `q\n${matrix} cm\n/Photo Do\nQ\n`;
    object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Photo ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    object(contentId, `<< /Length ${drawing.length} >>\nstream\n${drawing}endstream`);
    object(imageId, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.size} >>\nstream\n`, image, '\nendstream');
  });
  const xref = size;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return { file: new File(chunks, 'Photos of pages.pdf', { type: 'application/pdf' }), pages };
}
