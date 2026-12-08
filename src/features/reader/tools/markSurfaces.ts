import type {ReaderLayer, ReaderQuoteAnchor} from '../../../data/reader';
import {maxQuoteLength, quoteAnchor} from './markAnchors';

export const markSurfaceSelector = '[data-reader-mark-layer]';
const ignored = '.reader-interactive, .reader-caption:empty, script, style, button, nav, input, textarea, select, ' +
  '.reader-mark-toolbar, .reader-mark-selection, .reader-support, .reader-message, .reader-search-answer, [data-reader-mark-ignore]';
const block = 'h1,h2,div,p,pre,li,summary,th,td,caption,figcaption,br';

type Point = {node: Node; offset: number};
type TextRun = {
  value: string; start: number; end: number; before: Point; after: Point; page?: number;
  raw?: string; textNode?: Node; leading: number; direct: boolean;
};

export type MarkSurface = {
  element: HTMLElement;
  layer: ReaderLayer;
  page?: number;
  pageCount?: number;
  documentId?: string;
  text: string;
  runs: TextRun[];
};

function scannedPage(element: Element) {
  const page = Number(element.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage);
  return Number.isSafeInteger(page) && page > 0 ? page : undefined;
}

/** Store one run per text node, with DOM offsets calculated only for a selected quote. */
export function indexMarkSurface(element: HTMLElement, layer: ReaderLayer, page?: number): MarkSurface {
  const runs: TextRun[] = [];
  let offset = 0;
  function append(raw: string, before: Point, after: Point, physicalPage?: number, textNode?: Node) {
    const normalized = raw.normalize('NFC').replace(/\s+/gu, ' ');
    const leading = normalized.startsWith(' ') && (!offset || runs.at(-1)?.value.endsWith(' ')) ? 1 : 0;
    const value = normalized.slice(leading);
    if (!value) return;
    runs.push({value, start: offset, end: offset + value.length, before, after, page: physicalPage,
      raw: textNode ? raw : undefined, textNode, leading, direct: normalized === raw});
    offset += value.length;
  }
  function walk(node: Node, before: Point, after: Point, physicalPage?: number) {
    if (node.nodeType === Node.TEXT_NODE) {
      const raw = node.nodeValue ?? '';
      append(raw, {node, offset: 0}, {node, offset: raw.length}, physicalPage, node);
      return;
    }
    if (!(node instanceof Element) || node.matches(ignored)) return;
    if (node !== element && node.matches(markSurfaceSelector)) return;
    const nextPage = scannedPage(node) ?? physicalPage;
    if (node.matches('.lemma-math')) {
      append(node.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? node.textContent ?? '', before, after, nextPage);
      return;
    }
    if (node.matches(block)) append(' ', before, before, nextPage);
    for (let child = 0; child < node.childNodes.length; child++) {
      walk(node.childNodes[child], {node, offset: child}, {node, offset: child + 1}, nextPage);
    }
    if (node.matches(block)) append(' ', after, after, nextPage);
  }
  walk(element, {node: element, offset: 0}, {node: element, offset: element.childNodes.length}, page);
  const last = runs.at(-1);
  if (last?.value.endsWith(' ')) {
    last.value = last.value.slice(0, -1);
    last.end--;
    if (!last.value) runs.pop();
  }
  return {element, layer, page, text: runs.map(run => run.value).join(''), runs};
}

export function readMarkSurfaces(root: HTMLElement, page?: number) {
  return [...root.querySelectorAll<HTMLElement>(markSurfaceSelector)].flatMap(element => {
    const layer = element.dataset.readerMarkLayer;
    if (layer !== 'original' && layer !== 'explained' && layer !== 'crash') return [];
    if (!element.hasAttribute('data-reader-mark-pdf')) return [indexMarkSurface(element, layer)];
    const textLayer = element.querySelector<HTMLElement>('.textLayer');
    if (!textLayer) return [];
    const displayed = Number(textLayer.getAttribute('aria-label')?.match(/\d+$/)?.[0]);
    const pageCount = Number(textLayer.closest<HTMLElement>('[data-reader-pdf-pages]')?.dataset.readerPdfPages);
    return [{...indexMarkSurface(textLayer, layer, displayed || page),
      documentId: textLayer.closest<HTMLElement>('[data-reader-pdf-id]')?.dataset.readerPdfId,
      pageCount: Number.isSafeInteger(pageCount) && pageCount > 0 ? pageCount : undefined}];
  });
}

function lowerBound(runs: TextRun[], movedPast: (run: TextRun) => boolean) {
  let from = 0, to = runs.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (movedPast(runs[middle])) from = middle + 1;
    else to = middle;
  }
  return from;
}

function singlePage(surface: MarkSurface, from: number, to: number) {
  const start = lowerBound(surface.runs, run => run.end <= from);
  const page = surface.runs[start]?.page;
  if (!page) return undefined;
  for (let i = start; i < surface.runs.length && surface.runs[i].start < to; i++) {
    if (surface.runs[i].page !== page) return undefined;
  }
  return page;
}

export function surfacePageBounds(surface: MarkSurface, page: number) {
  const first = surface.runs.find(run => run.page === page);
  let last: TextRun | undefined;
  for (let i = surface.runs.length - 1; i >= 0; i--) {
    if (surface.runs[i].page === page) {last = surface.runs[i]; break;}
  }
  return first && last ? {from: first.start, to: last.end} : undefined;
}

function surfaceAnchor(surface: MarkSurface, from: number, to: number) {
  const page = singlePage(surface, from, to);
  const bounds = page && surfacePageBounds(surface, page);
  return bounds ? quoteAnchor(surface.text.slice(bounds.from, bounds.to), from - bounds.from, to - bounds.from, page) :
    quoteAnchor(surface.text, from, to);
}

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// Graphemes cover combining accents and composing Hangul Jamo. Walk lazily;
// unchanged text runs need no normalization mapping at all.
function* normalizedGroups(raw: string): Generator<{0: string; index: number}> {
  for (const chunk of raw.matchAll(/\s+|\S+/gu)) {
    if (/^\s/u.test(chunk[0])) {yield chunk; continue;}
    for (const part of graphemes.segment(chunk[0])) yield {0: part.segment, index: chunk.index + part.index};
  }
}

function textPoint(run: TextRun, relative: number, edge: 'start' | 'end'): Point {
  if (!run.textNode || run.raw === undefined) return edge === 'start' ? run.before : run.after;
  const target = relative + run.leading;
  if (run.direct) return {node: run.textNode, offset: target};
  let normalized = 0;
  for (const group of normalizedGroups(run.raw)) {
    const value = /^\s/u.test(group[0]) ? ' ' : group[0].normalize('NFC');
    if (target <= normalized) return {node: run.textNode, offset: group.index};
    normalized += value.length;
    if (target <= normalized) return {node: run.textNode,
      offset: target === normalized || edge === 'end' ? group.index + group[0].length : group.index};
  }
  return {node: run.textNode, offset: run.raw.length};
}

function textOffset(run: TextRun, rawOffset: number, edge: 'start' | 'end') {
  if (run.direct) return Math.max(0, Math.min(run.value.length, rawOffset - run.leading));
  let normalized = 0;
  for (const group of normalizedGroups(run.raw ?? '')) {
    if (rawOffset <= group.index) break;
    const length = /^\s/u.test(group[0]) ? 1 : group[0].normalize('NFC').length;
    if (rawOffset < group.index + group[0].length) {
      if (edge === 'end') normalized += length;
      break;
    }
    normalized += length;
  }
  return Math.max(0, Math.min(run.value.length, normalized - run.leading));
}

export type SelectedMark = {surface: MarkSurface; anchor: ReaderQuoteAnchor | null};

export function selectedMark(surfaces: MarkSurface[], selection: Selection | null): SelectedMark | null {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const nearest = (node: Node) => elementFor(node)?.closest(markSurfaceSelector);
  const surface = surfaces.find(({element}) => element.contains(range.startContainer) && element.contains(range.endContainer) &&
    nearest(range.startContainer) === element.closest(markSurfaceSelector) && nearest(range.endContainer) === element.closest(markSurfaceSelector));
  if (!surface) return null;
  const {runs, text} = surface;
  const start = range.cloneRange(), end = range.cloneRange();
  start.collapse(true);
  end.collapse(false);
  const first = lowerBound(runs, run => start.comparePoint(run.after.node, run.after.offset) <= 0);
  const last = lowerBound(runs, run => end.comparePoint(run.before.node, run.before.offset) < 0) - 1;
  if (!runs[first] || last < first) return null;
  let from = runs[first].start + (runs[first].textNode === range.startContainer ? textOffset(runs[first], range.startOffset, 'start') : 0);
  let to = runs[last].start + (runs[last].textNode === range.endContainer ? textOffset(runs[last], range.endOffset, 'end') : runs[last].value.length);
  while (text[from] === ' ') from++;
  while (text[to - 1] === ' ') to--;
  if (from >= to) return null;
  let count = 0;
  for (const _character of text.slice(from, to)) if (++count > maxQuoteLength) return {surface, anchor: null};
  return {surface, anchor: surfaceAnchor(surface, from, to)};
}

export function surfaceQuoteRange(surface: MarkSurface, from: number, to: number, page?: number) {
  const {runs} = surface;
  const start = lowerBound(runs, run => run.end <= from);
  const end = lowerBound(runs, run => run.start < to) - 1;
  if (end < start || !runs[start] || !runs[end]) return null;
  const hitPage = singlePage(surface, from, to);
  if (page !== undefined && page !== hitPage) return null;
  const before = textPoint(runs[start], from - runs[start].start, 'start');
  const after = textPoint(runs[end], to - runs[end].start, 'end');
  const range = surface.element.ownerDocument.createRange();
  range.setStart(before.node, before.offset);
  range.setEnd(after.node, after.offset);
  return range;
}

function elementFor(node: Node) {
  return node instanceof Element ? node : node.parentElement;
}

export function currentMarkLocation(surfaces: MarkSurface[], layer: ReaderLayer, page?: number, pdf = false): ReaderQuoteAnchor {
  const native = surfaces.filter(item => item.layer === layer && item.page);
  const displayed = native.find(item => item.page === page) ?? native[0];
  const physical = layer === 'original' && (pdf || native.length) ? displayed?.page ?? page : undefined;
  const surface = physical ? native.find(item => item.page === physical && item.text) ??
    surfaces.find(item => item.layer === layer && item.text && surfacePageBounds(item, physical)) :
    surfaces.find(item => item.layer === layer && item.text);
  if (!surface?.text) {
    return layer === 'original' && (physical ?? page)
      ? {exact: '', prefix: '', suffix: '', page: physical ?? page}
      : {exact: '', prefix: '', suffix: '', start: 0, end: 0};
  }
  const {runs, element, text} = surface;
  const bounds = physical && surfacePageBounds(surface, physical);
  const scroller = element.closest('.reader-section-scroll, .reader-original-pane, dialog');
  const blocks = [...element.querySelectorAll('.reader-block, p, summary')];
  const top = scroller?.getBoundingClientRect().top ?? 0;
  const visible = blocks.find(item => item.getBoundingClientRect().bottom > top);
  const run = visible && runs.find(part => visible.contains(part.before.node) && part.value !== ' ' && (!physical || part.page === physical));
  const from = run ? run.start : bounds ? bounds.from : 0;
  const excerpt = Array.from(text.slice(from, Math.min(from + 160, bounds ? bounds.to : text.length))).slice(0, 80).join('').trimEnd();
  const to = from + excerpt.length;
  return surfaceAnchor(surface, from, to);
}

export function revealMarkRange(range: Range) {
  const element = elementFor(range.startContainer);
  if (!element) return;
  for (let proof = element.closest('details'); proof; proof = proof.parentElement?.closest('details') ?? null) {
    proof.open = true;
  }
  const scroller = element.closest<HTMLElement>('.reader-section-scroll, .reader-original-pane, .v8-sheet-body, dialog');
  if (scroller) {
    const bounds = range.getBoundingClientRect();
    scroller.scrollTop += bounds.top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3;
  } else element.scrollIntoView({block: 'center'});
}
