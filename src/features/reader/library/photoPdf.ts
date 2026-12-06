import { fittedImageSize } from '../../../ui/v7/ink/images';
import { pdfDocument } from '../../../../supabase/functions/reader-import/pdf';

interface PhotoPage { image: Blob; width: number; height: number; name: string }
// The quick_capture_file connector returns larger images as links instead of inline photos.
const INLINE_IMAGE_LIMIT = 4 * 1024 * 1024;

async function photoPage(file: File): Promise<PhotoPage> {
  const photo = await createImageBitmap(file).catch(() => { throw new Error(`Could not read ${file.name} as a photo.`); });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the photo pages.');
    const name = file.name.replace(/\.[^.]*$/, '') + '.jpg';
    for (const [edge, quality] of [[2400, .9], [2400, .76], [1600, .8], [900, .75]]) {
      const { width, height } = fittedImageSize(photo.width, photo.height, edge);
      canvas.width = width;
      canvas.height = height;
      context.fillStyle = 'white';
      context.fillRect(0, 0, width, height);
      context.drawImage(photo, 0, 0, width, height);
      const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (image && image.size <= INLINE_IMAGE_LIMIT) return { image, width, height, name };
    }
    throw new Error(`Could not prepare ${file.name} for transcription.`);
  } finally { photo.close(); }
}

/** A standard image-only PDF retains each selected page for the existing Sources upload and viewer. */
export async function photoPdf(files: readonly File[]) {
  const pages: PhotoPage[] = [];
  for (const file of files) pages.push(await photoPage(file));

  const kids = pages.map((_, index) => `${3 + index * 3} 0 R`).join(' ');
  const objects: (string | Blob)[][] = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    [`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`],
  ];
  pages.forEach(({ image, width, height }, index) => {
    const pageId = 3 + index * 3, contentId = pageId + 1, imageId = pageId + 2;
    const landscape = width > height;
    const pageWidth = landscape ? 792 : 612, pageHeight = landscape ? 612 : 792;
    const scale = Math.min(pageWidth / width, pageHeight / height);
    const w = width * scale, h = height * scale;
    const matrix = [w, 0, 0, h, (pageWidth - w) / 2, (pageHeight - h) / 2].map(value => value.toFixed(2)).join(' ');
    const drawing = `q\n${matrix} cm\n/Photo Do\nQ\n`;
    objects.push(
      [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Photo ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`],
      [`<< /Length ${drawing.length} >>\nstream\n${drawing}endstream`],
      [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.size} >>\nstream\n`, image, '\nendstream'],
    );
  });
  return { file: new File([pdfDocument(objects, 1)], 'Photos of pages.pdf', { type: 'application/pdf' }), pages };
}
