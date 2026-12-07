import {LemmaError} from '../../../data/api';
import {MAX_PAGE_CHARS} from '../../../pdf/text-source';
import {MAX_SOURCE_FILE_BYTES, textKind} from '../../../pdf/validate';
import {parseReaderDocument, parseReaderPdf} from '../../../reader/doc';
import {indexOriginal, nativePageTarget, textPageTargets} from '../shared/documentModel';
import type {LiveReadingBook} from '../shared/liveReader';
import type {ReadingTarget} from '../shared/readingModel';
import {textParts} from '../shared/readingContent';

export type CitationPage = {page: number; label?: string | null; body: string};

/** Resolve virtual pages against the same whole-document block IDs as Original. */
export async function textCitationTargets(book: LiveReadingBook, pages: readonly CitationPage[], originalFile?: Blob) {
  const outline = book.source.outline ?? [];
  if (book.pdf && !book.source.storage_path) {
    const document = await parseReaderPdf({pages: pages.map(page => ({...page, label: page.label ?? String(page.page)})),
      pageCount: book.pageCount ?? pages.at(-1)?.page ?? 0, outline, hasText: book.source.has_text});
    const indexed = indexOriginal(document, book.sections);
    const targets = new Map<number, ReadingTarget>();
    for (const [sectionId, section] of indexed.originals) for (const {block} of textParts(section.blocks)) {
      if (block.page && !targets.has(block.page)) targets.set(block.page, {sectionId, anchor: block.id});
    }
    return targets;
  }
  const starts = new Set(outline.map(item => item.page));
  const body = pages.map((page, index) => {
    const previous = pages[index - 1];
    if (!previous) return page.body;
    const hardCut = previous.body.length === MAX_PAGE_CHARS ||
      (previous.body.length === MAX_PAGE_CHARS - 1 && (page.body.codePointAt(0) ?? 0) > 0xffff);
    const continuation = hardCut && page.page === previous.page + 1 && !starts.has(page.page) &&
      !previous.body.includes('\n\n') && !page.body.includes('\n\n');
    return (continuation ? '' : '\n\n') + page.body;
  }).join('');
  const headings = pages.filter(page => starts.has(page.page)).map(page => page.body.trimStart());
  const tex = headings.length ? headings.some(heading => /^\\(?:chapter|section)\b/.test(heading)) :
    /^\s*\\(?:documentclass|chapter|section|subsection|begin\s*\{(?:document|theorem|proof|equation|align)\})/m.test(body);
  const kind = book.nativeOriginal ? (book.nativeOriginal.format === 'latex' && tex ? 'tex' : 'md') :
    textKind({name: book.source.filename ?? '', type: ''}) ?? (tex ? 'tex' : 'md');
  const parsePage = (text: string) => parseReaderDocument(new File([text], 'page.' + kind));
  const document = book.nativeOriginal ?? await (originalFile
    ? parseReaderDocument(new File([originalFile], book.source.filename, {type: originalFile.type}))
    : parsePage(body));
  const indexed = indexOriginal(document, book.sections);
  const outlineTarget = book.nativeOriginal ? nativePageTarget(indexed, outline) : undefined;
  const fragments = await Promise.all(pages.map(async ({page, body}) => ({page, document: await parsePage(body)})));
  const targets = textPageTargets(indexed, fragments, outline, outlineTarget);
  for (const {page} of pages) {
    const target = outlineTarget?.(page);
    if (!targets.has(page) && target) targets.set(page, target);
  }
  if (outlineTarget) {
    const lastPage = book.pageCount ?? outline.at(-1)?.page ?? 0;
    for (let page = 1; page <= lastPage; page++) {
      const target = outlineTarget(page);
      if (!targets.has(page) && target) targets.set(page, target);
    }
  }
  return targets;
}

export async function loadCitationTargets(book: LiveReadingBook, loadOriginalUrl: () => Promise<string | null>,
  signal: AbortSignal): Promise<ReadonlyMap<number, ReadingTarget>> {
  const {readCitationPages, readerIdentity} = await import('./readerApi');
  const identity = readerIdentity(book.ownerId);
  identity.verify();
  const pages = await readCitationPages(book.ownerId, book.id, signal);
  let file: Blob | undefined;
  if (!book.nativeOriginal && book.source.storage_path) {
    const url = await loadOriginalUrl();
    identity.verify();
    if (!url) throw new LemmaError('server', 'The original book file could not be loaded.');
    const response = await fetch(url, {signal});
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_SOURCE_FILE_BYTES) {
      throw new LemmaError('server', 'The original book file could not be loaded.');
    }
    file = await response.blob();
    if (file.size > MAX_SOURCE_FILE_BYTES) throw new LemmaError('server', 'The original book file is too large.');
  }
  identity.verify();
  const targets = await textCitationTargets(book, pages, file);
  identity.verify();
  return targets;
}
