import {useLayoutEffect, type RefObject} from 'react';
import type {SectionContent} from '../shared/readingContent';
import {isSearchTex, labelTarget, searchSpans, type ReaderSearchFocus, type SearchSpan} from './search';
import './readerSearch.css';

const highlightName = 'reader-search-result';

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

export function ReaderSearchPassage({focus}: {focus?: ReaderSearchFocus}) {
  if (focus?.hit.kind !== 'answer') return null;
  const {hit, query} = focus;
  return <aside className="reader-search-answer" tabIndex={-1} data-reader-saved-answer="">
    <h2>Saved answer</h2>
    <p dir="auto"><SearchText value={hit.excerpt ?? hit.snippet} query={query} quote={hit.quote}/></p>
  </aside>;
}

type Match = {element: HTMLElement; ranges: Range[]; inline?: boolean};

function textMatch(element: HTMLElement, query: string, pdf: boolean, page?: number): Match | undefined {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      const physicalPage = Number(parent?.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage);
      return !parent || parent.closest('[aria-hidden="true"],button,.lemma-math,.reader-mathml') ||
        (page !== undefined && physicalPage !== page)
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  let value = '';
  const runs: {node: Text; start: number; end: number}[] = [];
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.length) continue;
    if (pdf && value && !/\s$/u.test(value) && !/^\s/u.test(node.data)) value += ' ';
    const start = value.length;
    value += node.data;
    runs.push({node, start, end: value.length});
  }
  const ranges = searchSpans(value, query).flatMap(({start, end}: SearchSpan) => {
    const first = runs.find(run => start >= run.start && start < run.end);
    const last = runs.find(run => end > run.start && end <= run.end);
    if (!first || !last) return [];
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return [range];
  });
  if (!ranges.length) return;
  const passage = ranges[0].startContainer.parentElement?.closest<HTMLElement>('[data-reader-anchor]');
  return {element: passage ?? element, ranges};
}

export function findReaderSearchMatch(root: HTMLElement, {hit, query}: ReaderSearchFocus, content?: SectionContent): Match | undefined {
  const heading = root.querySelector<HTMLElement>('.reader-section h1');
  if (hit.kind === 'answer') {
    const saved = root.querySelector<HTMLElement>('[data-reader-saved-answer]');
    return saved ? {element: saved, ranges: [], inline: true} : undefined;
  }
  const section = root.querySelector<HTMLElement>('.reader-section[data-reader-mark-layer="' + hit.layer + '"], ' +
    '.reader-section [data-reader-mark-layer="' + hit.layer + '"]');
  if (hit.kind === 'label') {
    const current = content?.[hit.layer]?.localReferences;
    const resolved = (current && labelTarget(current.names, query)) ??
      (content && labelTarget(content.references.names, query));
    const anchor = hit.anchor ?? (resolved && resolved.sectionId === hit.sectionId ? resolved.anchor : undefined);
    const target = anchor && [heading, ...(section?.querySelectorAll<HTMLElement>('[data-reader-anchor]') ?? [])]
      .find(item => item?.dataset.readerAnchor === anchor);
    const element = target || heading;
    return element ? {element, ranges: []} : undefined;
  }
  const pdf = hit.kind === 'page' && hit.page && root.querySelector<HTMLElement>(
    '.reader-pdf-page .textLayer[aria-label="Selectable text for PDF page ' + hit.page + '"]',
  );
  const blocks = [...(section?.querySelectorAll<HTMLElement>('[data-reader-anchor]') ?? [])];
  const anchored = hit.anchor && [hit.layer === 'original' ? heading : null, ...blocks]
    .find(element => element?.dataset.readerAnchor === hit.anchor);
  for (const term of new Set([query, hit.quote])) {
    if (!term) continue;
    if (pdf) {
      const match = textMatch(pdf, term, true);
      if (match) return match;
    }
    if (section) {
      const formulas = [...(anchored ? anchored.querySelectorAll<HTMLElement>('.lemma-math,.reader-mathml') : []),
        ...section.querySelectorAll<HTMLElement>('.lemma-math,.reader-mathml')];
      const formula = formulas.find(element => {
        if (hit.kind === 'page' && Number(element.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage) !== hit.page) return false;
        const tex = element.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? element.textContent ?? '';
        return searchSpans(tex, term, undefined, isSearchTex(query)).length > 0;
      });
      if (formula) return {element: formula, ranges: []};
    }
    const candidates = [anchored, hit.kind === 'section' && !hit.anchor && heading, ...blocks];
    for (const element of candidates) {
      const match = element && textMatch(element, term, false, hit.kind === 'page' ? hit.page : undefined);
      if (match) return match;
    }
  }
}

export function useReaderSearchHighlight(
  root: RefObject<HTMLElement | null>, focus?: ReaderSearchFocus, content?: SectionContent,
) {
  useLayoutEffect(() => {
    const surface = root.current;
    if (!surface || !focus) return;
    let marked: HTMLElement | undefined;
    let visited: HTMLElement | undefined;
    const highlights = globalThis.CSS?.highlights;
    const clear = () => {
      marked?.removeAttribute('data-reader-search-match');
      highlights?.delete(highlightName);
    };
    const paint = () => {
      clear();
      const match = findReaderSearchMatch(surface, focus, content);
      if (!match) return;
      const canPaint = !!(highlights && typeof Highlight === 'function' && match.ranges.length);
      if (canPaint && highlights) highlights.set(highlightName, new Highlight(...match.ranges));
      marked = match.element;
      marked.dataset.readerSearchMatch = canPaint || match.inline ? 'text' : 'block';
      if (visited === marked) return;
      visited = marked;
      for (let parent = marked.parentElement; parent && parent !== surface; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      marked.scrollIntoView?.({block: 'center', inline: 'nearest'});
      const focusable = marked.closest<HTMLElement>('[tabindex]');
      focusable?.focus({preventScroll: true});
    };
    paint();
    // PDF.js attaches the selectable layer after the initial reader render.
    const observer = new MutationObserver(paint);
    observer.observe(surface, {childList: true, characterData: true, subtree: true});
    return () => {
      observer.disconnect();
      clear();
    };
  }, [root, focus, content]);
}
