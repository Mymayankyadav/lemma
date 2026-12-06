import type {ReaderMark} from '../../../data/reader';
import type {SectionContent} from '../shared/readingContent';
import type {ReadingSection} from '../shared/readingModel';
import {findMarkQuote, normalizeMarkText} from './markAnchors';
import {resolveLayerMark, type MarkStatus} from './markModel';
import {surfacePageBounds, surfaceQuoteRange, type MarkSurface} from './markSurfaces';

export type PdfMarkEvidence = {pageCount: number; pages: ReadonlyMap<number, string>; documentId?: string};
type SectionRange = Pick<ReadingSection, 'pageFrom' | 'pageTo'>;

function matchesSavedContext(text: string, mark: ReaderMark, from: number, to: number) {
  const prefix = normalizeMarkText(mark.anchor.prefix), suffix = normalizeMarkText(mark.anchor.suffix);
  if (!prefix && !suffix) return false;
  return (!prefix || text.slice(Math.max(0, from - prefix.length - 1), from).trimEnd().endsWith(prefix)) &&
    (!suffix || text.slice(to, to + suffix.length + 1).trimStart().startsWith(suffix));
}

/** Only a complete native text range can disprove or relocate a PDF quote. */
export function resolvePdfMark(mark: ReaderMark, evidence?: PdfMarkEvidence, section?: SectionRange): {status: MarkStatus; page?: number} | undefined {
  if (!evidence || mark.layer !== 'original' || !mark.anchor.page || !mark.anchor.exact) return;
  const {pageCount, pages} = evidence;
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return;
  const clamp = (page: number) => Math.max(1, Math.min(pageCount, page));
  const from = Math.min(clamp(section?.pageFrom ?? 1), clamp(mark.anchor.page));
  const to = Math.max(from, clamp(section?.pageTo ?? pageCount), clamp(mark.anchor.page));
  let text = '';
  const spans: {page: number; from: number; to: number}[] = [];
  for (let page = from; page <= to; page++) {
    if (!pages.has(page)) {
      const savedText = pages.get(mark.anchor.page);
      if (savedText === undefined) return;
      const normalized = normalizeMarkText(savedText);
      const local = findMarkQuote(normalized, mark.anchor);
      return local.status === 'found' && matchesSavedContext(normalized, mark, local.from, local.to)
        ? {status: 'found', page: mark.anchor.page} : undefined;
    }
    if (text) text += ' ';
    const start = text.length;
    text += normalizeMarkText(pages.get(page)!);
    spans.push({page, from: start, to: text.length});
  }
  const saved = spans.find(span => span.page === mark.anchor.page);
  const preferred = saved && {...saved, localOffsets: true};
  const result = findMarkQuote(text, preferred ? mark.anchor : {...mark.anchor, start: undefined, end: undefined}, preferred);
  return result.status === 'found' ? {status: 'found', page: spans.find(span => span.to > result.from)?.page} :
    {status: result.status};
}

export function resolveMarkLocation(
  mark: ReaderMark, content: SectionContent | undefined, pdf: boolean, section?: ReadingSection, evidence?: PdfMarkEvidence,
) {
  const inferred = resolveLayerMark(mark, content, pdf, section?.title);
  const native = pdf ? resolvePdfMark(mark, evidence, section) : undefined;
  // A quote selected in the transcription may never have appeared verbatim in
  // native text. Either source can confirm it; absence needs both sources.
  if (native?.status === 'found') return native;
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
    for (const surface of surfaces) {
      if (surface.layer !== mark.layer || !surface.text || (surface.page && page && surface.page !== page)) continue;
      const physical = originalPdf && mark.anchor.page !== undefined ? page : undefined;
      const bounds = physical === undefined ? undefined : surfacePageBounds(surface, physical);
      if (physical !== undefined && !bounds) continue;
      // Physical anchors use page-local offsets and cannot be confirmed by an
      // unpaged heading or a stronger-context copy on another displayed page.
      const offset = bounds?.from ?? 0;
      const text = bounds ? surface.text.slice(bounds.from, bounds.to) : surface.text;
      const anchor = physical !== undefined && physical !== mark.anchor.page
        ? {...mark.anchor, start: undefined, end: undefined} : mark.anchor;
      const hit = findMarkQuote(text, anchor);
      if (hit.status === 'found') {
        const range = surfaceQuoteRange(surface, hit.from + offset, hit.to + offset, physical);
        if (range) {ranges.push(range); page ??= surface.page;}
      } else if (!(pdf && mark.layer === 'original' && hit.status === 'missing') &&
          (hit.status === 'ambiguous' || status === 'unverified')) status = hit.status;
    }
    results.set(mark.id, {status: ranges.length ? 'found' : status, ranges, page});
  }
  return results;
}
