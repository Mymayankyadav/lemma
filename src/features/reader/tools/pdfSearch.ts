import type {PDFDocumentProxy} from 'pdfjs-dist';
import {DocumentBuilder} from '../../../reader/doc/document';
import {buildPdf} from '../../../reader/doc/pdf';
import type {ReaderBook, ReadingSection} from '../shared/readingModel';
import {isReaderLabelQuery, labelTarget, searchSpans, type ReaderSearchHit, type SearchSpan} from './search';

type PdfSearchTask = {
  promise: Promise<Pick<PDFDocumentProxy, 'numPages' | 'getPage'>>;
  destroy: () => Promise<void>;
};

function sectionForPage(sections: readonly ReadingSection[], page: number) {
  const ordered = [...sections].sort((a, b) => a.ord - b.ord || a.id.localeCompare(b.id));
  const ranged = ordered.filter(section => section.pageFrom != null && section.pageTo != null);
  const containing = ranged.filter(section => page >= section.pageFrom! && page <= section.pageTo!);
  // Match the SQL page target, including its ranged-before-unranged fallback.
  return containing.sort((a, b) => (a.pageTo! - a.pageFrom!) - (b.pageTo! - b.pageFrom!) ||
    b.ord - a.ord || a.id.localeCompare(b.id))[0] ?? ranged[0] ?? ordered[0];
}

function nativeLabel(texts: readonly string[], query: string, page: number, pageCount: number) {
  if (!isReaderLabelQuery(query)) return;
  const number = query.match(/[\p{L}]?\d+(?:\.\d+)*[\p{L}]?/u)?.[0];
  for (const text of texts) for (const line of text.split('\n')) {
    if (number && !line.includes(number)) continue;
    const builder = new DocumentBuilder('pdf');
    buildPdf({pages: [{page, label: String(page), body: line}], pageCount, outline: [], hasText: true}, builder);
    const names = new Map(Object.keys(builder.document.references).map(name => [name, {sectionId: '', page}]));
    if (labelTarget(names, query)) return line.trim();
  }
}

/** Search selectable text one page at a time, without a canvas or OCR dependency. */
export async function searchPdfDocument(
  book: ReaderBook, query: string, task: PdfSearchTask, signal: AbortSignal, verify: () => void,
): Promise<ReaderSearchHit[]> {
  let cancel: () => void;
  const aborted = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason ?? new DOMException('Search cancelled.', 'AbortError'));
    signal.addEventListener('abort', cancel, {once: true});
    if (signal.aborted) cancel();
  });
  const wait = <T,>(promise: Promise<T>) => Promise.race([promise, aborted]);
  const check = () => {signal.throwIfAborted(); verify();};
  try {
    const pdf = await wait(task.promise);
    check();
    const hits: ReaderSearchHit[] = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      check();
      const page = await wait(pdf.getPage(number));
      try {
        check();
        const content = await wait(page.getTextContent());
        check();
        const items = content.items.filter(item => 'str' in item);
        // TextLayer runs can split either words or spaces at font boundaries.
        // Support both renderings, preserving actual line breaks in the joined one.
        const texts = [items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join(''),
          items.map(item => item.str + (item.hasEOL ? '\n' : '')).join('')];
        const section = sectionForPage(book.sections, number);
        if (!section) continue;
        const label = nativeLabel(texts, query, number, pdf.numPages);
        if (label) {
          hits.push({id: 'pdf-label:' + number, bookId: book.id, bookTitle: book.title,
            sectionId: section.id, sectionTitle: section.title, layer: 'original', kind: 'label', page: number,
            snippet: label, quote: label, rank: 122});
          continue;
        }
        let found: {text: string; match: SearchSpan} | undefined;
        for (const text of texts) {
          const match = searchSpans(text, query, undefined, undefined, 1)[0];
          if (match) {found = {text, match}; break;}
        }
        if (!found) continue;
        const {text, match} = found;
        const start = Math.max(0, match.start - 100), end = Math.min(text.length, match.end + 220);
        hits.push({id: String(number), bookId: book.id, bookTitle: book.title,
          sectionId: section.id, sectionTitle: section.title, layer: 'original', kind: 'page', page: number,
          snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
          quote: text.slice(match.start, match.end), rank: 70});
      } finally {page.cleanup();}
    }
    check();
    return hits;
  } finally {
    signal.removeEventListener('abort', cancel!);
    await task.destroy().catch(() => {});
  }
}
