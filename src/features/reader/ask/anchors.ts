import { READER_LAYERS } from '../shared/readingModel';
import type { ReaderQuoteAnchor } from '../../../data/reader';
import { CONTEXT_LIMIT, normaliseQuote, QUOTE_LIMIT, type Passage } from './model';

export const passageSelector = '[data-reader-passage]';
const boundaries = 'p,h1,h2,h3,h4,h5,h6,li,pre,th,td,summary,figcaption,.reader-block,.textLayer span';
const ignored = 'button,input,textarea,select,nav,[hidden],.reader-figure,.katex-html,' +
  '.reader-mark-toolbar,.reader-mark-selection,.reader-support,.reader-message,.reader-search-answer,' +
  '[data-reader-mark-ignore],[data-reader-passage-ignore]';

type Part = { node: Text; start: number; end: number };

function passageText(pane: Element) {
  const walker = pane.ownerDocument.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  const parts: Part[] = [];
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
    parts.push({ node, start, end: text.length });
    lastBlock = block;
  }
  return { text, parts };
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

  const { text, parts } = passageText(pane);
  let start: number | undefined, end: number | undefined;
  for (const part of parts) {
    if (!selectedRange.intersectsNode(part.node)) continue;
    const left = part.node === selectedRange.startContainer ? selectedRange.startOffset : 0;
    const right = part.node === selectedRange.endContainer ? selectedRange.endOffset : part.node.length;
    if (left >= right) continue;
    start ??= part.start + left;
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
  const before = Array.from(text.slice(0, start));
  const page = Number(pane.dataset.readerPage);
  return { sectionId, layer, text: normaliseQuote(trimmed), anchor: {
    exact, prefix: normaliseQuote(before.slice(-CONTEXT_LIMIT).join('')),
    suffix: normaliseQuote(Array.from(text.slice(excerptEnd)).slice(0, CONTEXT_LIMIT).join('')),
    start: before.length, end: before.length + selectedCharacters.length,
    ...(Number.isSafeInteger(page) && page > 0 ? { page } : {}),
  } };
}

/** Restore the saved occurrence first, falling back to a unique contextual quote after a rewrite. */
export function quotedRange(pane: HTMLElement, anchor: ReaderQuoteAnchor): Range | null {
  if (!anchor.exact || (anchor.page && Number(pane.dataset.readerPage) !== anchor.page)) return null;
  const { text, parts } = passageText(pane);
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
  const first = parts.find(part => start >= part.start && start < part.end);
  const last = parts.find(part => end > part.start && end <= part.end);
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
