import type { IngestResult } from '../../../pdf/ingest';

/** Only ambiguous short/repeated text needs another look at the page layout. */
export function ambiguousPdfText(pages: IngestResult['pages']) {
  const bodies = pages.map(page => page.body.trim());
  return bodies.some(Boolean) && (bodies.some(body => body.length <= 512) || (bodies.length > 1 && new Set(bodies).size === 1));
}

export type PdfTextLayout = 'digital' | 'scan' | null;

/** Positive body-text evidence can also identify digital pages below the legacy text threshold. */
export async function pdfTextLayout(file: File): Promise<PdfTextLayout> {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
  const identity = () => [1, 0, 0, 1, 0, 0];
  const multiply = (a: number[], b: ArrayLike<number>) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  let digital = false;
  try {
    const document = await task.promise;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      try {
        const [left, bottom, right, top] = page.view, width = right - left, height = top - bottom;
        const content = await page.getTextContent();
        const selectableBody = content.items.some(item => {
          if (!('str' in item) || !item.str.trim()) return false;
          const [a, b, , , x, y] = item.transform, scale = Math.hypot(a, b) || 1;
          const endX = x + a / scale * item.width, endY = y + b / scale * item.width;
          return Math.max(x, endX) > left + width * .1 && Math.min(x, endX) < right - width * .1 &&
            Math.max(y, endY) + item.height > bottom + height * .1 && Math.min(y, endY) < top - height * .1;
        });
        // A selectable cover cannot classify the scanned pages that follow it.
        if (selectableBody) { digital = true; continue; }
        const operators = await page.getOperatorList(), stack: number[][] = [];
        let matrix = identity();
        const largeImage = (transform: number[]) => {
          const [a, b, c, d, e, f] = transform;
          const xs = [e, a + e, c + e, a + c + e], ys = [f, b + f, d + f, b + d + f];
          const w = Math.max(0, Math.min(right, Math.max(...xs)) - Math.max(left, Math.min(...xs)));
          const h = Math.max(0, Math.min(top, Math.max(...ys)) - Math.max(bottom, Math.min(...ys)));
          return w >= width * .5 && h >= height * .5 && w * h >= width * height * .4;
        };
        for (let i = 0; i < operators.fnArray.length; i++) {
          const op = operators.fnArray[i], args = operators.argsArray[i];
          if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
            stack.push(matrix);
            if (op === OPS.paintFormXObjectBegin && args[0]) matrix = multiply(matrix, args[0]);
          } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? identity();
          else if (op === OPS.transform) matrix = multiply(matrix, args);
          else if ((op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageMaskXObject) && largeImage(matrix))
            return 'scan';
        }
      } finally { page.cleanup(); }
    }
    return digital ? 'digital' : null;
  } finally { await task.destroy().catch(() => undefined); }
}

/** A page-sized raster with only margin text is still a scan. No rendering is needed. */
export async function hasScannedBody(file: File): Promise<boolean> {
  return await pdfTextLayout(file) === 'scan';
}
