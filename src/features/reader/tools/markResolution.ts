import type {ReaderMark} from '../../../data/reader';
import type {SectionContent} from '../shared/readingContent';
import type {ReadingSection} from '../shared/readingModel';
import {findMarkQuote, markContextScore, markPageFragments, matchesMarkContext, normalizeMarkText} from './markAnchors';
import {resolveLayerMark, transcribedMarkContextScore, type MarkLocation, type MarkStatus} from './markModel';
import {surfacePageBounds, surfaceQuoteRange, type MarkSurface} from './markSurfaces';

export type PdfMarkEvidence = {pageCount: number; pages: ReadonlyMap<number, string>; documentId?: string};
type SectionRange = Pick<ReadingSection, 'pageFrom' | 'pageTo'>;

/** Only a complete native text range can disprove or relocate a PDF quote. */
export function resolvePdfMark(mark: ReaderMark, evidence?: PdfMarkEvidence, section?: SectionRange): MarkLocation | undefined {
  if (!evidence || mark.layer !== 'original' || !mark.anchor.page || !mark.anchor.exact) return;
  const {pageCount, pages} = evidence;
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return;
  const clamp = (page: number) => Math.max(1, Math.min(pageCount, page));
  const from = Math.min(clamp(section?.pageFrom ?? 1), clamp(mark.anchor.page));
  const to = Math.max(from, clamp(section?.pageTo ?? pageCount), clamp(mark.anchor.page));
  let text = '', previousEmpty = false;
  const spans: {page: number; from: number; to: number}[] = [];
  for (let page = from; page <= to; page++) {
    if (!pages.has(page)) {
      const savedText = pages.get(mark.anchor.page);
      if (savedText === undefined) return;
      const normalized = normalizeMarkText(savedText);
      const local = findMarkQuote(normalized, mark.anchor);
      return local.status === 'found' && matchesMarkContext(normalized, mark.anchor, local.from, local.to)
        ? {status: 'found', page: mark.anchor.page} : undefined;
    }
    const body = normalizeMarkText(pages.get(page)!);
    // An unindexed page cannot establish a continuous physical quotation.
    if (text) text += !body || previousEmpty ? '\0' : ' ';
    const start = text.length;
    text += body;
    previousEmpty = !body;
    spans.push({page, from: start, to: text.length});
  }
  const saved = spans.find(span => span.page === mark.anchor.page);
  const preferred = saved && {...saved, localOffsets: true};
  const result = findMarkQuote(text, preferred ? mark.anchor : {...mark.anchor, start: undefined, end: undefined}, preferred);
  if (result.status !== 'found') {
    if (result.status === 'missing' && text.includes('\0') &&
        findMarkQuote(text.replace(/\0+/gu, ' '), mark.anchor).status !== 'missing') return {status: 'unverified'};
    return {status: result.status};
  }
  const fragments = markPageFragments(text, result.from, result.to, spans);
  if (!fragments) return {status: 'unverified'};
  return {status: 'found', page: spans.find(span => span.to > result.from)?.page,
    ...(fragments.length ? {fragments} : {})};
}

export function resolveMarkLocation(
  mark: ReaderMark, content: SectionContent | undefined, pdf: boolean, section?: ReadingSection, evidence?: PdfMarkEvidence,
): MarkLocation {
  const inferred = resolveLayerMark(mark, content, pdf, section?.title);
  const native = pdf ? resolvePdfMark(mark, evidence, section) : undefined;
  // A quote selected in the transcription may never have appeared verbatim in
  // native text. Either source can confirm it; absence needs both sources.
  if (native?.status === 'found') {
    if (inferred.status === 'found' && inferred.page !== undefined && inferred.page !== native.page) {
      const transcribedScore = transcribedMarkContextScore(mark, content, inferred.page);
      const pages = native.fragments?.map(fragment => fragment.page) ?? (native.page ? [native.page] : []);
      const text = normalizeMarkText(pages.map(page => evidence?.pages.get(page) ?? '').join(' '));
      const found = findMarkQuote(text, mark.anchor);
      const nativeScore = found.status === 'found' ? markContextScore(text, mark.anchor, found.from, found.to) : 0;
      if (transcribedScore > nativeScore) return inferred;
    }
    return native;
  }
  if (pdf && mark.layer === 'original' && mark.anchor.page && inferred.page !== undefined &&
      inferred.page !== mark.anchor.page && !native) return {status: 'unverified' as const, page: mark.anchor.page};
  return inferred.status === 'unverified' && native && (native.status !== 'missing' || content) ? native : inferred;
}

export function resolveMarkSurfaces(
  marks: ReaderMark[], sectionId: string, surfaces: MarkSurface[], content: SectionContent | undefined, pdf: boolean,
  context: {section?: ReadingSection; evidence?: PdfMarkEvidence} = {},
) {
  const results = new Map<string, {status: MarkStatus; ranges: Range[]; page?: number}>();
  for (const mark of marks) {
    if (mark.section_id !== sectionId || !mark.anchor.exact) continue;
    let status: MarkStatus = 'unverified';
    const inferred = resolveMarkLocation(mark, content, pdf, context.section, context.evidence);
    const originalPdf = pdf && mark.layer === 'original';
    let page = inferred.page ?? (originalPdf ? mark.anchor.page : undefined);
    const ranges: Range[] = [];
    if (originalPdf && inferred.status === 'missing') {
      results.set(mark.id, {status: 'missing', ranges, page});
      continue;
    }
    if (originalPdf && inferred.fragments?.length) {
      for (const fragment of inferred.fragments) for (const surface of surfaces) {
        if (surface.layer !== mark.layer || surface.page && surface.page !== fragment.page) continue;
        const bounds = surfacePageBounds(surface, fragment.page);
        if (!bounds) continue;
        const raw = surface.text.slice(bounds.from, bounds.to), text = raw.trim();
        const offset = bounds.from + raw.length - raw.trimStart().length;
        const hit = findMarkQuote(text, fragment.anchor);
        if (hit.status !== 'found' || fragment.atStart && hit.from !== 0 || fragment.atEnd && hit.to !== text.length) continue;
        const range = surfaceQuoteRange(surface, hit.from + offset, hit.to + offset, fragment.page);
        if (range) ranges.push(range);
      }
      results.set(mark.id, {status: ranges.length ? 'found' : 'unverified', ranges, page});
      continue;
    }
    let bestContext = 0, transcriptionMounted = false;
    for (const surface of surfaces) {
      if (surface.layer !== mark.layer || !surface.text || (surface.page && page && surface.page !== page)) continue;
      const physical = originalPdf && mark.anchor.page !== undefined ? page : undefined;
      const bounds = physical === undefined ? undefined : surfacePageBounds(surface, physical);
      if (physical !== undefined && !bounds) continue;
      if (bounds && surface.page === undefined) transcriptionMounted = true;
      // Physical anchors use page-local offsets and cannot be confirmed by an
      // unpaged heading or a stronger-context copy on another displayed page.
      const offset = bounds?.from ?? 0;
      const text = bounds ? surface.text.slice(bounds.from, bounds.to) : surface.text;
      const anchor = physical !== undefined && physical !== mark.anchor.page
        ? {...mark.anchor, start: undefined, end: undefined} : mark.anchor;
      const hit = findMarkQuote(text, anchor);
      if (hit.status === 'found') {
        const score = physical === undefined ? 0 : markContextScore(text, anchor, hit.from, hit.to);
        if (score < bestContext) continue;
        const range = surfaceQuoteRange(surface, hit.from + offset, hit.to + offset, physical);
        if (range) {
          if (score > bestContext) ranges.length = 0;
          bestContext = score;
          ranges.push(range);
          page ??= surface.page;
        }
      } else if (!(pdf && mark.layer === 'original' && hit.status === 'missing') &&
          (hit.status === 'ambiguous' || status === 'unverified')) status = hit.status;
    }
    // A stronger transcription can identify the saved passage even when only
    // the native page is mounted. Do not paint its weaker native duplicate.
    if (originalPdf && mark.anchor.page !== undefined && page !== undefined && ranges.length && !transcriptionMounted &&
        transcribedMarkContextScore(mark, content, page) > bestContext) ranges.length = 0;
    results.set(mark.id, {status: ranges.length ? 'found' : status, ranges, page});
  }
  return results;
}
