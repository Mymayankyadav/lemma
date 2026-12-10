import { READER_LAYERS } from '../shared/readingModel';
import type { ReaderQuoteAnchor } from '../../../data/reader';
import { CONTEXT_LIMIT, normaliseQuote, QUOTE_LIMIT, type Passage } from './model';

export const passageSelector = '[data-reader-passage]';
const boundaries = 'p,h1,h2,h3,h4,h5,h6,li,pre,th,td,summary,figcaption,.reader-block,.textLayer span';
const ignored = 'button,input,textarea,select,nav,[hidden],.reader-figure,.katex-html,' +
  '.reader-mark-toolbar,.reader-mark-selection,.reader-support,.reader-message,.reader-search-answer,' +
  '[data-reader-mark-ignore],[data-reader-passage-ignore]';

type Part = { node: Text; start: number; end: number; page?: number };

function pageNumber(value?: string) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : undefined;
}

function passageText(pane: Element) {
  const walker = pane.ownerDocument.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  const parts: Part[] = [];
  const pages = new Map<number, {start: number; end: number}>();
  let text = '', lastBlock: Element | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent || !node.length || parent.closest(passageSelector) !== pane || parent.closest(ignored)) continue;
    const math = parent.closest('.katex-mathml');
    if (math?.querySelector('annotation') && !parent.closest('annotation')) continue;
    const closed = parent.closest('details:not([open])');
    if (closed && parent.closest('summary')?.parentElement !== closed) continue;
    const block = parent.closest(boundaries);
    if (text && block !== lastBlock) text += ' ';
    const start = text.length;
    text += node.data;
    const page = pageNumber(parent.closest<HTMLElement>('[data-reader-mark-page]')?.dataset.readerMarkPage);
    parts.push({ node, start, end: text.length, page });
    if (page) pages.set(page, {start: pages.get(page)?.start ?? start, end: text.length});
    lastBlock = block;
  }
  return { text, parts, pages };
}

const elementOf = (node: Node) => node instanceof Element ? node : node.parentElement;

export function selectedPassage(root: HTMLElement, range: Range, sectionId: string): Passage | null {
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return null;
  const pane = elementOf(range.startContainer)?.closest<HTMLElement>(passageSelector);
  if (!pane || !pane.contains(range.endContainer) || elementOf(range.endContainer)?.closest(passageSelector) !== pane) return null;
  const layer = READER_LAYERS.find(candidate => candidate === pane.dataset.readerPassage);
  if (!layer) return null;

  // KaTeX's selectable glyphs are separate from its semantic TeX annotation.
  // Expand a selection ending inside a formula to that whole formula.
  const firstMath = elementOf(range.startContainer)?.closest('.katex-html')?.closest('.katex');
  const lastMath = elementOf(range.endContainer)?.closest('.katex-html')?.closest('.katex');
  const selectedRange = range.cloneRange();
  if (firstMath) selectedRange.setStartBefore(firstMath);
  if (lastMath) selectedRange.setEndAfter(lastMath);

  const { text, parts, pages } = passageText(pane);
  let start: number | undefined, end: number | undefined, blockPage: number | undefined;
  let crossesPages = false;
  for (const part of parts) {
    if (!selectedRange.intersectsNode(part.node)) continue;
    const left = part.node === selectedRange.startContainer ? selectedRange.startOffset : 0;
    const right = part.node === selectedRange.endContainer ? selectedRange.endOffset : part.node.length;
    if (left >= right) continue;
    if (start === undefined) {
      start = part.start + left;
      blockPage = part.page;
    }
    crossesPages ||= part.page !== blockPage;
    end = part.start + right;
  }
  if (start === undefined || end === undefined) return null;
  const selected = text.slice(start, end);
  start += selected.length - selected.trimStart().length;
  const trimmed = selected.trim();
  const selectedCharacters = Array.from(trimmed);
  const excerpt = selectedCharacters.slice(0, QUOTE_LIMIT).join('').trimEnd();
  const exact = normaliseQuote(excerpt);
  if (!exact) return null;
  const excerptEnd = start + excerpt.length;
  const bounds = !crossesPages && blockPage ? pages.get(blockPage) : undefined;
  const before = Array.from(text.slice(bounds?.start ?? 0, start));
  const page = crossesPages ? undefined : blockPage ?? pageNumber(pane.dataset.readerPage);
  return { sectionId, layer, text: normaliseQuote(trimmed), anchor: {
    exact, prefix: normaliseQuote(before.slice(-CONTEXT_LIMIT).join('')),
    suffix: normaliseQuote(Array.from(text.slice(excerptEnd, bounds?.end)).slice(0, CONTEXT_LIMIT).join('')),
    start: before.length, end: before.length + selectedCharacters.length,
    ...(page ? { page } : {}),
  } };
}

/** Restore the saved occurrence first, falling back to a unique contextual quote after a rewrite. */
export function quotedRange(pane: HTMLElement, anchor: ReaderQuoteAnchor): Range | null {
  if (!anchor.exact) return null;
  const indexed = passageText(pane);
  const bounds = anchor.page ? indexed.pages.get(anchor.page) : undefined;
  if (anchor.page && !bounds && (indexed.pages.size || pageNumber(pane.dataset.readerPage) !== anchor.page)) return null;
  const offset = bounds?.start ?? 0;
  const text = indexed.text.slice(offset, bounds?.end);
  const exact = normaliseQuote(anchor.exact);
  const prefix = normaliseQuote(anchor.prefix);
  const suffix = normaliseQuote(anchor.suffix);
  const contextMatches = (start: number, end: number) => normaliseQuote(text.slice(0, start)).endsWith(prefix) &&
    normaliseQuote(text.slice(end)).startsWith(suffix);
  const characters = Array.from(text);
  const span = anchor.start === undefined || anchor.end === undefined ? 0 : anchor.end - anchor.start;
  let start = anchor.start === undefined ? -1 : characters.slice(0, anchor.start).join('').length;
  let end = anchor.end === undefined ? -1 : characters.slice(0, anchor.end).join('').length;
  if (!exact) return null;
  const rawExcerpt = anchor.start === undefined ? '' : characters.slice(anchor.start, anchor.start + Math.min(QUOTE_LIMIT, span)).join('').trimEnd();
  if (start < 0 || (anchor.end ?? 0) > characters.length || normaliseQuote(rawExcerpt) !== exact || !contextMatches(start, start + rawExcerpt.length)) {
    const escaped = exact.split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const matches: [number, number][] = [];
    for (const match of text.matchAll(new RegExp(escaped.join('\\s+'), 'gu'))) {
      const stop = match.index + match[0].length;
      if (contextMatches(match.index, stop)) {
        const restoredEnd = match.index + Array.from(text.slice(match.index)).slice(0, span).join('').length;
        matches.push([match.index, Math.max(stop, restoredEnd)]);
      }
      if (matches.length > 1) return null;
    }
    if (!matches.length) return null;
    [start, end] = matches[0];
  }
  start += offset;
  end += offset;
  const first = indexed.parts.find(part => start >= part.start && start < part.end);
  const last = indexed.parts.find(part => end > part.start && end <= part.end);
  if (!first || !last) return null;
  const range = pane.ownerDocument.createRange();
  const firstMath = first.node.parentElement?.closest('.katex-mathml')?.closest('.katex');
  const lastMath = last.node.parentElement?.closest('.katex-mathml')?.closest('.katex');
  if (firstMath) range.setStartBefore(firstMath);
  else range.setStart(first.node, start - first.start);
  if (lastMath) range.setEndAfter(lastMath);
  else range.setEnd(last.node, end - last.start);
  return range;
}

/** Older turns saved offsets and an excerpt. Recover their full selection from the same reading surface. */
export function restorePassageText(root: HTMLElement, passage: Passage): string | undefined {
  const {start, end} = passage.anchor;
  if (start === undefined || end === undefined) return;
  for (const pane of root.querySelectorAll<HTMLElement>(passageSelector)) {
    if (pane.dataset.readerPassage !== passage.layer) continue;
    const range = quotedRange(pane, passage.anchor);
    if (!range) continue;
    const restored = selectedPassage(root, range, passage.sectionId);
    if (restored?.anchor.exact === passage.anchor.exact && restored.anchor.start !== undefined &&
        restored.anchor.end === restored.anchor.start + (end - start)) return restored.text;
  }
}
