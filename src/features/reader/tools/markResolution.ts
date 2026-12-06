import type {ReaderMark} from '../../../data/reader';
import type {SectionContent} from '../shared/readingContent';
import {findMarkQuote} from './markAnchors';
import {resolveLayerMark, type MarkStatus} from './markModel';
import {surfacePageBounds, surfaceQuoteRange, type MarkSurface} from './markSurfaces';

export function resolveMarkSurfaces(
  marks: ReaderMark[], sectionId: string, surfaces: MarkSurface[], content: SectionContent | undefined, pdf: boolean,
) {
  const results = new Map<string, {status: MarkStatus; ranges: Range[]; page?: number}>();
  for (const mark of marks) {
    if (mark.section_id !== sectionId || !mark.anchor.exact) continue;
    let status: MarkStatus = 'unverified';
    const inferred = resolveLayerMark(mark, content, pdf);
    let page = inferred.page;
    const ranges: Range[] = [];
    for (const surface of surfaces) {
      if (surface.layer !== mark.layer || !surface.text || (surface.page && page && surface.page !== page)) continue;
      const originalPdf = pdf && mark.layer === 'original';
      const hint = inferred.page ?? mark.anchor.page;
      const bounds = hint && surfacePageBounds(surface, hint);
      const preferred = bounds ? {...bounds, localOffsets: originalPdf} : undefined;
      const anchor = originalPdf && !surface.page && !preferred ? {...mark.anchor, start: undefined, end: undefined} : mark.anchor;
      const hit = findMarkQuote(surface.text, anchor, preferred);
      if (hit.status === 'found') {
        const range = surfaceQuoteRange(surface, hit.from, hit.to, inferred.page);
        if (range) {ranges.push(range); page ??= surface.page;}
      } else if (!(pdf && mark.layer === 'original' && hit.status === 'missing') &&
          (hit.status === 'ambiguous' || status === 'unverified')) status = hit.status;
    }
    results.set(mark.id, {status: ranges.length ? 'found' : status, ranges, page});
  }
  return results;
}
