import {useLayoutEffect, useState, type RefObject} from 'react';
import type {SectionContent} from '../shared/readingContent';
import type {ReaderBook, ReadingLayer} from '../shared/readingModel';
import {
  isGeneratedSearchHit, isReaderLabelQuery, isSearchTex, labelTarget, numberedHeadingAnchor,
  pdfSearchTexts, pdfTextMatches, searchSpans, taggedEquationAnchor, type ReaderSearchFocus, type ReaderSearchHit, type SearchSpan,
} from './search';
import {revealMarkRange} from './markSurfaces';
import './readerSearch.css';

const highlightName = 'reader-search-result';
const currentHighlightName = 'reader-v8-find-current';

export function SearchText({value, query, quote}: {value: string; query: string; quote?: string}) {
  const spans = searchSpans(value, query, quote);
  const pieces = [];
  let next = 0;
  for (const {start, end} of spans) {
    pieces.push(value.slice(next, start), <mark key={start}>{value.slice(start, end)}</mark>);
    next = end;
  }
  return <>{pieces}{value.slice(next)}</>;
}

export function ReaderSearchPassage({focus, fallback = false, v8 = false}: {focus?: ReaderSearchFocus; fallback?: boolean; v8?: boolean}) {
  if (!focus || focus.hit.kind !== 'answer' && !fallback) return null;
  const {hit, query} = focus;
  return <aside className="reader-search-answer" tabIndex={-1}
    data-reader-saved-answer={hit.kind === 'answer' ? '' : undefined}
    data-reader-search-excerpt={hit.kind === 'answer' ? undefined : ''}>
    <h2>{hit.kind === 'answer' ? 'Saved answer' : 'Search match'}</h2>
    {v8 && isGeneratedSearchHit(hit) && <p className="reader-attribution">Written by Claude</p>}
    <p dir="auto"><SearchText value={hit.excerpt ?? hit.snippet} query={query} quote={hit.quote}/></p>
  </aside>;
}

type Match = {
  element: HTMLElement; ranges: Range[]; inline?: boolean;
  contexts?: Map<Range, {before: string; after: string}>;
  formulas?: Map<Range, HTMLElement>;
};

function readerTextWalker(element: HTMLElement, pdf: boolean, page?: number) {
  const originalArticle = element.matches('.reader-section[data-reader-mark-layer="original"]');
  return element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const parent = node.nodeType === Node.ELEMENT_NODE ? node as HTMLElement : node.parentElement;
      const physicalPage = Number(parent?.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage);
      if (!parent || parent.closest('[aria-hidden="true"],button,.reader-interactive,.reader-search-answer,[data-reader-mark-ignore]') ||
          (page !== undefined && physicalPage && physicalPage !== page)) return NodeFilter.FILTER_REJECT;
      if (page !== undefined && physicalPage !== page &&
          (node.nodeType === Node.TEXT_NODE || parent.matches('.lemma-math,.reader-mathml'))) return NodeFilter.FILTER_REJECT;
      if (originalArticle && !parent.closest('h1,.reader-mark-blocks') &&
          (node.nodeType === Node.TEXT_NODE || parent.matches('.lemma-math,.reader-mathml'))) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.ELEMENT_NODE && (parent.matches('.lemma-math,.reader-mathml') || pdf && parent.tagName === 'BR')) return NodeFilter.FILTER_ACCEPT;
      if (parent.closest('.lemma-math,.reader-mathml')) return NodeFilter.FILTER_REJECT;
      return node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
}

function textMatch(
  element: HTMLElement, query: string, pdf: boolean, page?: number, wholeWords = false,
  joinedPdf = false, wholeLine = false, startWithin?: HTMLElement, includeFormulas = false,
): Match | undefined {
  const walker = readerTextWalker(element, pdf, page);
  let value = '';
  let previousBlock: Element | null | undefined;
  let previousDisplay: Element | null | undefined, lastMath: number | undefined;
  const mathBoundaries = !pdf && isSearchTex(query);
  const runs: {node: Node; atomic: boolean; start: number; end: number}[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const atomic = node.nodeType === Node.ELEMENT_NODE;
    if (atomic && pdf && (node as HTMLElement).tagName === 'BR') {value += '\n'; continue;}
    const data = atomic ? (node as HTMLElement).querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? node.textContent ?? '' : (node as Text).data;
    if (!data) continue;
    const block = (atomic ? node as HTMLElement : node.parentElement)?.closest('h1,h2,h3,h4,p,pre,li,th,td,caption,figcaption,[data-reader-anchor]');
    const display = (atomic ? node as HTMLElement : node.parentElement)?.closest('.reader-equation');
    if (mathBoundaries && value && (previousBlock && block !== previousBlock && (display || previousDisplay) ||
        atomic && lastMath !== undefined && /^[\s{}$]*$/u.test(value.slice(lastMath)))) value += '\0';
    if ((pdf && !joinedPdf || previousBlock && block !== previousBlock) && value && !/\s$/u.test(value) && !/^\s/u.test(data)) value += ' ';
    const start = value.length;
    value += data;
    runs.push({node, atomic, start, end: value.length});
    if (atomic) lastMath = value.length;
    previousBlock = block;
    previousDisplay = display;
  }
  const offset = startWithin ? runs.find(run => startWithin.contains(run.node))?.start : 0;
  if (offset === undefined) return;
  let formula: HTMLElement | undefined;
  const formulas = new Map<Range, HTMLElement>();
  const contexts = new Map<Range, {before: string; after: string}>();
  const ranges = searchSpans(value.slice(offset), query).flatMap((span: SearchSpan) => {
    const start = span.start + offset, end = span.end + offset;
    if (wholeLine) {
      const from = value.lastIndexOf('\n', start - 1) + 1;
      const next = value.indexOf('\n', end);
      if (value.slice(from, start).trim() || value.slice(end, next < 0 ? value.length : next).trim()) return [];
    }
    if (wholeWords) {
      const word = /[\p{L}\p{N}_]/u;
      const before = value.slice(Math.max(0, start - 2), start).match(/.$/u)?.[0] ?? '';
      const after = value.slice(end, end + 2).match(/^./u)?.[0] ?? '';
      const first = value.slice(start, end).match(/^./u)?.[0] ?? '';
      const last = value.slice(start, end).match(/.$/u)?.[0] ?? '';
      if (word.test(first) && word.test(before) || word.test(last) && word.test(after)) return [];
    }
    const first = runs.find(run => start >= run.start && start < run.end);
    const last = runs.find(run => end > run.start && end <= run.end);
    if (!first || !last || startWithin && !startWithin.contains(first.node)) return [];
    const atomicFormula = first === last && first.atomic ? first.node as HTMLElement : undefined;
    if (atomicFormula && !includeFormulas) {formula ??= atomicFormula; return [];}
    const range = document.createRange();
    if (first.atomic) range.setStartBefore(first.node); else range.setStart(first.node, start - first.start);
    if (last.atomic) range.setEndAfter(last.node); else range.setEnd(last.node, end - last.start);
    if (atomicFormula) formulas.set(range, atomicFormula);
    contexts.set(range, {before: value.slice(Math.max(0, start - 80), start), after: value.slice(end, end + 80)});
    return [range];
  });
  if (!ranges.length) return formula ? {element: formula, ranges: []} : pdf && !joinedPdf
    ? textMatch(element, query, true, page, wholeWords, true, wholeLine, startWithin) : undefined;
  const passage = ranges[0].startContainer.parentElement?.closest<HTMLElement>('[data-reader-anchor]');
  return {element: startWithin ?? passage ?? element, ranges, contexts, formulas};
}

function findPdfOccurrence(element: HTMLElement, query: string, occurrence: number): Match | undefined {
  const walker = readerTextWalker(element, true);
  const runs: {node: Node; str: string; hasEOL: boolean}[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLBRElement) runs.push({node, str: '', hasEOL: true});
    else if (node instanceof Text && node.data) runs.push({node, str: node.data, hasEOL: false});
  }
  const matches = pdfTextMatches(pdfSearchTexts(runs), query);
  const current = matches[occurrence];
  if (!current) return;
  const ranges = [current, ...matches.filter(match => match !== current)].map(({first, last}) => {
    const range = element.ownerDocument.createRange();
    range.setStart(runs[first.run].node, first.offset);
    range.setEnd(runs[last.run].node, last.offset);
    return range;
  });
  return {element, ranges};
}

function readerSearchSection(root: HTMLElement, layer: ReadingLayer) {
  return root.querySelector<HTMLElement>('.reader-section[data-reader-mark-layer="' + layer + '"], ' +
    '.reader-section [data-reader-mark-layer="' + layer + '"]');
}

/** Expand repeated words in the loaded reading surface into separately visitable hits. */
export function mountedFindHits(root: HTMLElement, book: ReaderBook, sectionId: string, layer: ReadingLayer, query: string): ReaderSearchHit[] {
  if (isReaderLabelQuery(query) || isSearchTex(query)) return [];
  const section = book.sections.find(item => item.id === sectionId);
  const surface = readerSearchSection(root, layer);
  const match = surface && textMatch(surface, query, false);
  const ranges = match?.ranges;
  if (!section || !ranges || ranges.length < 2) return [];
  return ranges.map((range, occurrence) => {
    const quote = range.toString();
    const before = range.startContainer.textContent?.slice(Math.max(0, range.startOffset - 50), range.startOffset) ?? '';
    const after = range.endContainer.textContent?.slice(range.endOffset, range.endOffset + 60) ?? '';
    const page = book.pdf && layer === 'original' ?
      Number(range.startContainer.parentElement?.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage) || section.pageFrom || undefined : undefined;
    return {
      id: ['find', sectionId, layer, occurrence].join(':'),
      kind: layer === 'original' ? 'section' : 'layer',
      bookId: book.id, bookTitle: book.title, sectionId, sectionTitle: section.title,
      layer, occurrence, page, quote, matchContext: match?.contexts?.get(range) ?? {before, after}, snippet: before + quote + after, rank: 85,
    };
  });
}

export function findReaderSearchMatch(
  root: HTMLElement, {hit, query}: ReaderSearchFocus, content?: SectionContent, pdfBook = false,
): Match | undefined {
  const heading = root.querySelector<HTMLElement>('.reader-section h1');
  if (hit.kind === 'answer') {
    const saved = root.querySelector<HTMLElement>('[data-reader-saved-answer]');
    return saved ? {element: saved, ranges: [], inline: true} : undefined;
  }
  const section = readerSearchSection(root, hit.layer);
  if (section && hit.occurrence !== undefined && hit.kind !== 'page') {
    const anchored = hit.anchor && [hit.layer === 'original' ? heading : null, ...section.querySelectorAll<HTMLElement>('[data-reader-anchor]')]
      .find(element => element?.dataset.readerAnchor === hit.anchor);
    const match = textMatch(section, query, false, undefined, false, false, false, anchored || undefined, true);
    const matches = match?.ranges ?? [];
    const current = matches[hit.occurrence];
    if (current) {
      const formula = match?.formulas?.get(current);
      if (formula) return {element: formula, ranges: []};
      const element = current.startContainer.parentElement?.closest<HTMLElement>('[data-reader-anchor],h1') ?? section;
      return {element, ranges: [current, ...matches.filter(range => range !== current)]};
    }
  }
  const nativeLabel = pdfBook && hit.layer === 'original' && hit.kind === 'label' && hit.page !== undefined && !hit.anchor;
  const physicalPage = pdfBook && (hit.kind === 'page' || nativeLabel) ? hit.page : undefined;
  const tagQuote = hit.quote && /^\\tag\*?\s*\{\s*[\p{L}\p{N}.]+\s*\}$/u.test(hit.quote) ? hit.quote : undefined;
  const tagged = !hit.anchor && tagQuote ? taggedEquationAnchor(content?.[hit.layer]?.blocks ?? [], query) : undefined;
  const declaredHeading = !hit.anchor && (hit.kind === 'layer' || hit.kind === 'label' || hit.kind === 'section' && !pdfBook)
    ? numberedHeadingAnchor(content?.[hit.layer]?.blocks ?? [], query) : undefined;
  if (!nativeLabel && (hit.kind === 'label' || tagged || declaredHeading)) {
    const current = content?.[hit.layer]?.localReferences;
    const resolved = (current && labelTarget(current.names, query)) ??
      (hit.layer === 'original' && content ? labelTarget(content.references.names, query) : undefined);
    const anchor = hit.kind === 'label'
      ? hit.anchor ?? (resolved && resolved.sectionId === hit.sectionId ? resolved.anchor : undefined) ??
        taggedEquationAnchor(content?.[hit.layer]?.blocks ?? [], query) ?? declaredHeading
      : tagged ?? declaredHeading;
    const target = anchor && [hit.layer === 'original' ? heading : null, ...(section?.querySelectorAll<HTMLElement>('[data-reader-anchor]') ?? [])]
      .find(item => item?.dataset.readerAnchor === anchor);
    const element = target || (hit.kind === 'label' ? heading : undefined);
    if (element && (physicalPage === undefined ||
        Number(element.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage) === physicalPage)) return {element, ranges: []};
  }
  const pdf = physicalPage && root.querySelector<HTMLElement>(
    '.reader-pdf-page .textLayer[aria-label="Selectable text for PDF page ' + physicalPage + '"]',
  );
  const blocks = [...(section?.querySelectorAll<HTMLElement>('[data-reader-anchor]') ?? [])];
  const anchored = hit.anchor && [hit.layer === 'original' ? heading : null, ...blocks]
    .find(element => element?.dataset.readerAnchor === hit.anchor);
  const candidates = [anchored, hit.kind === 'section' && !hit.anchor && heading, ...blocks.filter(block => block !== anchored), section];
  const terms = [...new Set([query, hit.quote])].filter((term): term is string => !!term);
  if (pdf && nativeLabel && hit.quote) {
    const declaration = textMatch(pdf, hit.quote, true, undefined, false, false, true);
    if (declaration) return declaration;
  }
  if (pdf && !nativeLabel && hit.occurrence !== undefined) {
    const match = findPdfOccurrence(pdf, query, hit.occurrence);
    if (match) return match;
  } else if (pdf && !nativeLabel) for (const term of tagQuote ? [tagQuote, ...terms] : terms) {
    const match = textMatch(pdf, term, true, undefined, term !== query && !isSearchTex(query));
    if (match) return match;
  }
  function matchElement(element: HTMLElement, term: string, startWithin?: HTMLElement): Match | undefined {
    const match = textMatch(element, term, false, physicalPage, term !== query && !isSearchTex(query), false, false, startWithin);
    if (match || startWithin) return match;
    const formula = [...element.querySelectorAll<HTMLElement>('.lemma-math,.reader-mathml')].find(item => {
      if (physicalPage !== undefined && Number(item.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage) !== physicalPage) return false;
      const tex = item.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? item.textContent ?? '';
      return searchSpans(tex, term, undefined, true).length > 0;
    });
    return formula ? {element: formula, ranges: []} : undefined;
  }
  if (nativeLabel) {
    // Native text may contain only a prose mention of an OCR declaration.
    // Keep the verified declaration quote, or show its source excerpt.
    if (hit.quote) for (const element of candidates) {
      const match = element && matchElement(element, hit.quote);
      if (match) return match;
    }
    const excerpt = root.querySelector<HTMLElement>('[data-reader-search-excerpt]');
    return excerpt ? {element: excerpt, ranges: [], inline: true} : undefined;
  }
  // SQL discovers raw tags without parsing Markdown. A code example remains a
  // text hit; search its exact command before an earlier prose number.
  if (tagQuote && !hit.anchor) for (const element of candidates) {
    const match = element && matchElement(element, tagQuote);
    if (match) return match;
  }
  for (const element of candidates) {
    if (!element) continue;
    for (const term of terms) {
      const match = matchElement(element, term);
      if (match) return match;
    }
    // A match can start in the selected block and continue into the next one.
    if (element === anchored && section?.contains(element)) for (const term of terms) {
      const match = matchElement(section, term, element);
      if (match) return match;
    }
  }
  const excerpt = root.querySelector<HTMLElement>('[data-reader-search-excerpt]');
  return excerpt ? {element: excerpt, ranges: [], inline: true} : undefined;
}

export function useReaderSearchHighlight(
  root: RefObject<HTMLElement | null>, focus?: ReaderSearchFocus, content?: SectionContent, pdfBook = false, v8 = false,
) {
  const [fallback, setFallback] = useState(false);
  useLayoutEffect(() => {
    const surface = root.current;
    if (!surface || !focus) {setFallback(false); return;}
    let marked: HTMLElement | undefined;
    let visited: HTMLElement | undefined;
    const highlights = globalThis.CSS?.highlights;
    const clear = () => {
      marked?.removeAttribute('data-reader-search-match');
      highlights?.delete(highlightName);
      if (v8) highlights?.delete(currentHighlightName);
    };
    const paint = () => {
      clear();
      const match = findReaderSearchMatch(surface, focus, content, pdfBook);
      const nativeLabel = pdfBook && focus.hit.layer === 'original' && focus.hit.kind === 'label' &&
        focus.hit.page !== undefined && !focus.hit.anchor;
      setFallback(Boolean(content && (focus.hit.kind !== 'label' || nativeLabel) &&
        (!match || match.element.hasAttribute('data-reader-search-excerpt'))));
      if (!match) return;
      const canPaint = !!(highlights && typeof Highlight === 'function' && match.ranges.length);
      if (canPaint && highlights) {
        const [current, ...others] = match.ranges;
        highlights.set(highlightName, new Highlight(...(v8 ? others : match.ranges)));
        if (v8) {
          const highlight = new Highlight(current);
          highlight.priority = 2;
          highlights.set(currentHighlightName, highlight);
        }
      }
      marked = match.element;
      marked.dataset.readerSearchMatch = canPaint || match.inline ? 'text' : 'block';
      if (visited === marked) return;
      visited = marked;
      for (let parent = marked.parentElement; parent && parent !== surface; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      if (match.ranges.length) revealMarkRange(match.ranges[0]);
      else marked.scrollIntoView?.({block: 'center', inline: 'nearest'});
      if (!v8 || !surface.querySelector('.reader-v8-find')) {
        const focusable = marked.closest<HTMLElement>('[tabindex]');
        focusable?.focus({preventScroll: true});
      }
    };
    paint();
    // PDF.js attaches the selectable layer after the initial reader render.
    const observer = new MutationObserver(paint);
    observer.observe(surface, {childList: true, characterData: true, subtree: true});
    return () => {
      observer.disconnect();
      clear();
    };
  }, [root, focus, content, pdfBook, v8]);
  return fallback;
}
