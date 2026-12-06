import type {ReaderLayer, ReaderQuoteAnchor} from '../../../data/reader';
import {maxQuoteLength, quoteAnchor} from './markAnchors';

export const markSurfaceSelector = '[data-reader-mark-layer]';
const ignored = '.reader-interactive, .reader-caption:empty, script, style, [data-reader-mark-ignore]';
const block = 'h1,h2,div,p,pre,li,summary,th,td,caption,figcaption,br';

type Point = {node: Node; offset: number};
type Character = {value: string; before: Point; after: Point; offset: number; page?: number};

export type MarkSurface = {
  element: HTMLElement;
  layer: ReaderLayer;
  page?: number;
  text: string;
  characters: Character[];
};

function scannedPage(element: Element) {
  const page = Number(element.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage);
  return Number.isSafeInteger(page) && page > 0 ? page : undefined;
}

/** Keep each character's DOM points so highlighting never replaces React or PDF.js text nodes. */
export function indexMarkSurface(element: HTMLElement, layer: ReaderLayer, page?: number): MarkSurface {
  const characters: Character[] = [];
  let offset = 0;
  function append(raw: string, before: Point, after: Point, physicalPage?: number) {
    for (const char of raw.normalize('NFC')) {
      const value = /\s/u.test(char) ? ' ' : char;
      if (value === ' ' && (!characters.length || characters.at(-1)?.value === ' ')) continue;
      characters.push({value, before, after, offset, page: physicalPage});
      offset += value.length;
    }
  }
  function walk(node: Node, before: Point, after: Point, physicalPage?: number) {
    if (node.nodeType === Node.TEXT_NODE) {
      // Group combining marks with their base character before normalizing.
      for (const part of (node.nodeValue ?? '').matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
        append(part[0], {node, offset: part.index}, {node, offset: part.index + part[0].length}, physicalPage);
      }
      return;
    }
    if (!(node instanceof Element) || node.matches(ignored)) return;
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
  if (characters.at(-1)?.value === ' ') characters.pop();
  return {element, layer, page, text: characters.map(character => character.value).join(''), characters};
}

export function readMarkSurfaces(root: HTMLElement, page?: number) {
  return [...root.querySelectorAll<HTMLElement>(markSurfaceSelector)].flatMap(element => {
    const layer = element.dataset.readerMarkLayer;
    if (layer !== 'original' && layer !== 'explained' && layer !== 'crash') return [];
    if (!element.hasAttribute('data-reader-mark-pdf')) return [indexMarkSurface(element, layer)];
    const textLayer = element.querySelector<HTMLElement>('.textLayer');
    if (!textLayer) return [];
    // The PDF viewer can clamp a page request to the document's actual last page.
    const displayed = Number(textLayer.getAttribute('aria-label')?.match(/\d+$/)?.[0]);
    return [indexMarkSurface(textLayer, layer, displayed || page)];
  });
}

function lowerBound(characters: Character[], movedPast: (character: Character) => boolean) {
  let from = 0, to = characters.length;
  while (from < to) {
    const middle = Math.floor((from + to) / 2);
    if (movedPast(characters[middle])) from = middle + 1;
    else to = middle;
  }
  return from;
}

function singlePage(surface: MarkSurface, from: number, to: number) {
  const page = surface.characters[from]?.page;
  return page && surface.characters.slice(from, to).every(part => part.page === page) ? page : undefined;
}

export type SelectedMark = {surface: MarkSurface; anchor: ReaderQuoteAnchor | null};

export function selectedMark(surfaces: MarkSurface[], selection: Selection | null): SelectedMark | null {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const surface = surfaces.find(({element}) => element.contains(range.startContainer) && element.contains(range.endContainer));
  if (!surface) return null;
  const {characters, text} = surface;
  const start = range.cloneRange(), end = range.cloneRange();
  start.collapse(true);
  end.collapse(false);
  const compare = (edge: Range, point: Point) => edge.comparePoint(point.node, point.offset);
  let first = lowerBound(characters, char => compare(start, char.after) <= 0);
  let last = lowerBound(characters, char => compare(end, char.before) < 0);
  while (characters[first]?.value === ' ') first++;
  while (characters[last - 1]?.value === ' ') last--;
  if (first >= last) return null;
  const from = characters[first].offset;
  const to = characters[last - 1].offset + characters[last - 1].value.length;
  const anchor = last - first > maxQuoteLength ? null : quoteAnchor(text, from, to, singlePage(surface, first, last));
  return {surface, anchor};
}

export function surfaceQuoteRange(surface: MarkSurface, from: number, to: number, page?: number) {
  const {characters} = surface;
  const start = lowerBound(characters, character => character.offset + character.value.length <= from);
  const end = lowerBound(characters, character => character.offset < to) - 1;
  if (end < start || !characters[start] || !characters[end]) return null;
  const hitPage = singlePage(surface, start, end + 1);
  if (page && hitPage && page !== hitPage) return null;
  const range = surface.element.ownerDocument.createRange();
  range.setStart(characters[start].before.node, characters[start].before.offset);
  range.setEnd(characters[end].after.node, characters[end].after.offset);
  return range;
}

function elementFor(node: Node) {
  return node instanceof Element ? node : node.parentElement;
}

export function currentMarkLocation(surfaces: MarkSurface[], layer: ReaderLayer, page?: number): ReaderQuoteAnchor {
  const surface = surfaces.find(item => item.layer === layer && item.text);
  if (!surface) {
    return layer === 'original' && page
      ? {exact: '', prefix: '', suffix: '', page}
      : {exact: '', prefix: '', suffix: '', start: 0, end: 0};
  }
  const {characters, element, text} = surface;
  const scroller = element.closest('.reader-section-scroll, .reader-original-pane, dialog');
  const blocks = [...element.querySelectorAll('.reader-block, p, summary')];
  const top = scroller?.getBoundingClientRect().top ?? 0;
  const visible = blocks.find(item => item.getBoundingClientRect().bottom > top);
  const first = visible ? Math.max(0, characters.findIndex(part => visible.contains(part.before.node) && part.value !== ' ')) : 0;
  const last = Math.min(first + 80, characters.length);
  const from = characters[first].offset, to = characters[last]?.offset ?? text.length;
  return quoteAnchor(text, from, from + text.slice(from, to).trimEnd().length, singlePage(surface, first, last));
}

export function revealMarkRange(range: Range) {
  const element = elementFor(range.startContainer);
  if (!element) return;
  for (let proof = element.closest('details'); proof; proof = proof.parentElement?.closest('details') ?? null) {
    proof.open = true;
  }
  const scroller = element.closest<HTMLElement>('.reader-section-scroll, .reader-original-pane, dialog');
  if (scroller) {
    const bounds = range.getBoundingClientRect();
    scroller.scrollTop += bounds.top - scroller.getBoundingClientRect().top - scroller.clientHeight / 3;
  } else element.scrollIntoView({block: 'center'});
}
