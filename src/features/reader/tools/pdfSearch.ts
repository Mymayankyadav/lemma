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

function declarationHeading(line: string, label: string, title?: string, panel = false) {
  const span = searchSpans(line, label, undefined, false, 1)[0];
  if (span?.start !== 0) return false;
  let remainder = line.slice(span.end);
  const printedTitle = title && '(' + title + ')';
  if (printedTitle && remainder.trimStart().startsWith(printedTitle)) {
    remainder = remainder.trimStart().slice(printedTitle.length);
  }
  if (panel) remainder = remainder.replace(/^(\s*)\([a-z0-9]{1,3}\)(?=\s|$|[.:–—-])/iu, '$1');
  const rest = remainder.trimStart();
  // A parser-recognized label can also begin an ordinary sentence. Require a
  // heading boundary or a new statement before promoting it above prose.
  return !rest || /^(?:[.:]|[-–—](?!\s*\d))/u.test(rest) || /^\s+\p{Lu}/u.test(remainder);
}

const equationProse = /^(?:with|we|from|using|since|when|because|then|thus|hence|therefore|let|put|take|see|note|assume|suppose|choose|choosing|setting|substituting|equation|eq[.]?)\s+(?=[\p{L}\p{N}])/iu;

function pdfLabel(texts: readonly string[], query: string, page: number, pageCount: number) {
  if (!isReaderLabelQuery(query)) return;
  const number = query.match(/[\p{L}]?\d+(?:\.\d+)*[\p{L}]?/u)?.[0];
  for (const text of texts) {
    const lines = text.split('\n');
    for (const [lineIndex, line] of lines.entries()) {
      if (number && !line.includes(number)) continue;
      const builder = new DocumentBuilder('pdf');
      buildPdf({pages: [{page, label: String(page), body: line}], pageCount, outline: [], hasText: true}, builder);
      const keys = Object.keys(builder.document.references);
      const names = new Map(keys.map(name => [name, {sectionId: '', page}]));
      if (!labelTarget(names, query)) continue;
      let block = builder.document.sections[0]?.blocks[0];
      let quote = line.trim();
      if (block?.type === 'equation' && !block.text?.trim() && !block.tex?.trim()) {
        // A right-margin number may extract on its own line, as may a wrapped
        // prose reference. Only adjacent mathematics establishes a declaration.
        const adjacent = [lineIndex - 1, lineIndex + 1].find(index => {
          const math = lines[index]?.trim();
          if (!math || /\(\d+(?:\.\d+)*[a-z]?\)\s*$/iu.test(math)) return false;
          const joined = new DocumentBuilder('pdf');
          buildPdf({pages: [{page, label: String(page), body: math + ' ' + line.trim()}], pageCount, outline: [], hasText: true}, joined);
          const candidate = joined.document.sections[0]?.blocks[0];
          if (candidate?.type !== 'equation' || !candidate.text?.trim() || equationProse.test(candidate.text)) return false;
          block = candidate;
          quote = index < lineIndex ? math + '\n' + line.trim() : line.trim() + '\n' + math;
          return true;
        });
        if (adjacent === undefined) continue;
      }
      if (block?.type === 'theorem' && !declarationHeading(line.trim(), keys[0] ?? '', block.title)) continue;
      // A sentence may contain algebra and finish with an equation reference.
      // Its prose introduction must not outrank the actual numbered display.
      if (block?.type === 'equation' && equationProse.test(block.text ?? '')) continue;
      if (block?.type === 'figure') {
        const printed = line.trim().match(/^(?:figure|fig\.?)\s+(\d+(?:\.\d+)*)/i);
        if (!printed || printed[1] !== block.number || !declarationHeading(line.trim(), printed[0], undefined, true)) continue;
      }
      return quote;
    }
  }
}

/** Verify declarations in saved PDF transcriptions, including OCR-only books. */
export function searchPdfLabels(book: ReaderBook, query: string, pages: readonly {page: number; body: string}[]): ReaderSearchHit[] {
  const pageCount = Math.max(book.pageCount ?? 0, ...pages.map(page => page.page));
  return pages.flatMap(({page, body}) => {
    const section = sectionForPage(book.sections, page);
    const label = section && pdfLabel([body], query, page, pageCount);
    return label && section ? [{id: 'pdf-label:' + page, bookId: book.id, bookTitle: book.title,
      sectionId: section.id, sectionTitle: section.title, layer: 'original' as const, kind: 'label' as const,
      page, snippet: label, quote: label, rank: 121}] : [];
  });
}

/** Search selectable text one page at a time, without a canvas or OCR dependency. */
export async function searchPdfDocument(
  book: ReaderBook, query: string, task: PdfSearchTask, signal: AbortSignal, verify: () => void, occurrences = false,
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
        const label = pdfLabel(texts, query, number, pdf.numPages);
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
        for (const [occurrence, span] of (occurrences ? searchSpans(text, query) : [match]).entries()) {
          const start = Math.max(0, span.start - 100), end = Math.min(text.length, span.end + 220);
          hits.push({id: occurrences ? `pdf-find:${number}:${occurrence}` : String(number), bookId: book.id, bookTitle: book.title,
            sectionId: section.id, sectionTitle: section.title, layer: 'original', kind: 'page', page: number,
            ...(occurrences ? {occurrence, matchContext: {
              before: text.slice(Math.max(0, span.start - 80), span.start), after: text.slice(span.end, span.end + 80),
            }} : {}),
            snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
            quote: text.slice(span.start, span.end), rank: 70});
        }
      } finally {page.cleanup();}
    }
    check();
    return hits;
  } finally {
    signal.removeEventListener('abort', cancel!);
    await task.destroy().catch(() => {});
  }
}
