import {matchingQuoteOffsets, quoteMatch} from './readingContent';
import type {ReadingAnchor} from './readingModel';

export const READING_IDLE_MS = 60_000;
export const POSITION_DEBOUNCE_MS = 500;
export const PROGRESS_FLUSH_MS = 10_000;

const fraction = (n: number) => Math.max(0, Math.min(1, n));
const blockSelector = '[data-reader-block]';

const visibleBlocks = (scroller: HTMLElement) => [...scroller.querySelectorAll<HTMLElement>(blockSelector)]
  .filter(element => element.getClientRects().length > 0);
// Text content stays available before a proof or another disclosure is opened.
const blockText = (block: HTMLElement) => (block.textContent ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

function revealSavedProof(block: HTMLElement, quote: NonNullable<ReadingAnchor['quote']>) {
  const phrase = {...quote, prefix: '', suffix: ''};
  for (const proof of block.querySelectorAll<HTMLDetailsElement>('details:not([open])')) {
    const summary = proof.querySelector('summary');
    if (quoteMatch(blockText(proof), phrase) >= 0 && (!summary || quoteMatch(blockText(summary), phrase) < 0)) {
      proof.open = true;
    }
  }
}

/** Record a local block position and a quote that can be restored on a different viewport. */
export function captureReadingAnchor(scroller: HTMLElement, page?: number): ReadingAnchor {
  const top = scroller.getBoundingClientRect().top;
  const blocks = visibleBlocks(scroller);
  const index = blocks.findIndex(block => block.getBoundingClientRect().bottom > top + 1);
  const block = blocks[index < 0 ? blocks.length - 1 : index];
  const bounds = block?.getBoundingClientRect();
  const offset = bounds?.height ? (top - bounds.top) / bounds.height : 0;
  const anchor: ReadingAnchor = {
    block: block?.dataset.readerBlock ?? null,
    offset,
    fraction: fraction(scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight)),
    ...(page ? {page} : {}),
  };
  if (block && scroller.scrollTop > 1) {
    const text = Array.from(blockText(block));
    const local = Math.min(Math.max(0, text.length - 1), Math.floor(fraction(offset) * text.length));
    const snippet = text.slice(local, local + 64);
    const before = blocks.slice(0, index < 0 ? blocks.length - 1 : index);
    const start = before.reduce((sum, row) => sum + Array.from(blockText(row)).length + 1, local);
    anchor.quote = {
      exact: snippet.join(''), prefix: text.slice(Math.max(0, local - 24), local).join(''),
      suffix: text.slice(local + 64, local + 88).join(''), start, end: start + snippet.length,
      ...(page ? {page} : {}),
    };
  }
  return anchor;
}

export function scrollToReadingTarget(scroller: HTMLElement, target: string) {
  const element = [...scroller.querySelectorAll<HTMLElement>('[data-reader-anchor]')]
    .find(candidate => candidate.dataset.readerAnchor === target);
  if (!element) return false;
  let ancestor = element.parentElement;
  while (ancestor && ancestor !== scroller) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
    ancestor = ancestor.parentElement;
  }
  const offset = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  scroller.scrollTop += offset - 12;
  const focus = element instanceof HTMLDetailsElement ? element.querySelector('summary') : element;
  focus?.focus({preventScroll: true});
  return true;
}

type BlockPosition = {block: HTMLElement; relative: number};

function locateReadingQuote(blocks: HTMLElement[], quote: NonNullable<ReadingAnchor['quote']>) {
  let nearest: BlockPosition | undefined, byOffset: BlockPosition | undefined;
  let nearestDistance = Infinity;
  let start = 0;
  for (const block of blocks) {
    const text = blockText(block);
    const length = Array.from(text).length;
    const divisor = Math.max(1, length);
    if (quote.start !== undefined && quote.start >= start && quote.start <= start + length) {
      byOffset = {block, relative: (quote.start - start) / divisor};
    }
    let local = 0, previous = 0;
    for (const index of matchingQuoteOffsets(text, quote)) {
      local += Array.from(text.slice(previous, index)).length;
      previous = index;
      const distance = quote.start === undefined ? 0 : Math.abs(start + local - quote.start);
      if (distance === 0) return {block, relative: local / divisor};
      if (distance < nearestDistance) {
        nearest = {block, relative: local / divisor};
        nearestDistance = distance;
      }
    }
    start += length + 1;
  }
  return nearest ?? byOffset;
}

export function restoreReadingAnchor(scroller: HTMLElement, anchor: ReadingAnchor) {
  const blocks = visibleBlocks(scroller);
  const exactBlock = anchor.block ? blocks.find(element => element.dataset.readerBlock === anchor.block) : undefined;
  const quote = anchor.quote;
  const match = exactBlock && anchor.fraction > 0 && anchor.fraction < 1 && anchor.offset >= 0
    ? {block: exactBlock, relative: anchor.offset}
    : quote ? locateReadingQuote(blocks, quote) : undefined;
  if (match) {
    if (quote?.exact) revealSavedProof(match.block, quote);
    const bounds = match.block.getBoundingClientRect();
    scroller.scrollTop += bounds.top - scroller.getBoundingClientRect().top + bounds.height * match.relative;
  } else {
    scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight) * fraction(anchor.fraction);
  }
}

/** Monotonic clock. A tick ending late can only charge time through the last activity's idle deadline. */
export function readingClock(startedAt: number, active: boolean) {
  let lastTick = startedAt;
  let lastActivity = startedAt;
  let enabled = active;
  let accrued = 0;
  function tick(now: number) {
    const end = Math.min(now, lastActivity + READING_IDLE_MS);
    if (enabled) accrued += Math.max(0, end - lastTick);
    lastTick = Math.max(lastTick, now);
  }
  return {
    activity(now: number) { tick(now); lastActivity = Math.max(lastActivity, now); },
    active(now: number, next: boolean) {
      tick(now);
      if (next && !enabled) lastActivity = Math.max(lastActivity, now);
      enabled = next;
    },
    take(now: number) {
      tick(now);
      const seconds = Math.floor(accrued / 1000);
      accrued -= seconds * 1000;
      return seconds;
    },
  };
}
