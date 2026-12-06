import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {ReaderMark} from '../../../data/reader';
import type {SectionIndex} from '../shared/readingModel';
import {normalizeMarkText} from './markAnchors';
import type {PdfMarkEvidence} from './markResolution';

export const pdfMarkEvidenceKey = (documentKey: string) => ['reader-pdf-mark-evidence', documentKey] as const;

export function pdfMarkPages(marks: readonly ReaderMark[], index: SectionIndex, pageCount: number) {
  const pages = new Set<number>();
  const clamp = (page: number) => Math.max(1, Math.min(pageCount, page));
  for (const mark of marks) {
    const section = index.byId.get(mark.section_id);
    if (!section || mark.layer !== 'original' || !mark.anchor.exact || !mark.anchor.page) continue;
    const from = Math.min(clamp(section.pageFrom ?? 1), clamp(mark.anchor.page));
    const to = Math.max(from, clamp(section.pageTo ?? pageCount), clamp(mark.anchor.page));
    for (let page = from; page <= to; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

/** Read native text without mounting pages or retaining canvases and page proxies. */
export async function collectPdfMarkEvidence(
  pdf: Pick<PDFDocumentProxy, 'numPages' | 'fingerprints' | 'getPage'>, requested: readonly number[], signal: AbortSignal,
  cached?: PdfMarkEvidence,
): Promise<PdfMarkEvidence> {
  const documentId = pdf.fingerprints[0] ?? undefined;
  const pages = new Map(documentId && cached?.documentId === documentId && cached.pageCount === pdf.numPages
    ? cached.pages : undefined);
  for (const number of requested) {
    signal.throwIfAborted();
    if (pages.has(number)) continue;
    const page = await pdf.getPage(number);
    try {
      signal.throwIfAborted();
      const text = await page.getTextContent();
      signal.throwIfAborted();
      pages.set(number, normalizeMarkText(text.items.map(item => 'str' in item ? item.str + (item.hasEOL ? ' ' : '') : '').join('')));
    } finally {page.cleanup();}
  }
  return {documentId, pageCount: pdf.numPages, pages};
}
