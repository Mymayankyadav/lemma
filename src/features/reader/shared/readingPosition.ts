import {matchingQuoteOffsets} from './readingContent';
import type {ReadingAnchor} from './readingModel';

export const READING_IDLE_MS = 60_000;
export const POSITION_DEBOUNCE_MS = 500;
export const PROGRESS_FLUSH_MS = 10_000;

const fraction = (n: number) => Math.max(0, Math.min(1, n));
const blockSelector = '[data-reader-block]';

const visibleBlocks = (scroller: HTMLElement) => [...scroller.querySelectorAll<HTMLElement>(blockSelector)]
  .filter(element => element.getClientRects().length > 0);
const collapsedSpaces = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ');
const blockText = (block: HTMLElement) => collapsedSpaces(block.textContent ?? '').trim();

/** A movement after seeing another device's observation must be newer, even with clock skew. */
export function nextReadingObservationTime(previous: number, known: number, now = Date.now()) {
  return Math.max(now, previous + 1, known + 1);
}

function pdfViewportTop(scroller: HTMLElement) {
  const top = scroller.getBoundingClientRect().top + scroller.clientTop;
  const header = scroller.querySelector<HTMLElement>(':scope > [data-reader-scroll-heading]');
  return header ? Math.max(top, header.getBoundingClientRect().bottom) : top;
}

export function capturePdfReadingAnchor(scroller: HTMLElement, frame: HTMLElement, page: number): ReadingAnchor {
  const bounds = frame.getBoundingClientRect();
  return {
    block: null, offset: 0, fraction: 0,
    page, pdfOffset: fraction((pdfViewportTop(scroller) - bounds.top) / Math.max(1, bounds.height)),
  };
}

type ClosedProof = {proof: HTMLDetailsElement; start: number; end: number};

// Keep offsets in the full text so they work whether a proof is open or closed.
function closedProofRanges(block: HTMLElement, length: number) {
  const closed = block.querySelectorAll<HTMLDetailsElement>('details:not([open])');
  const ranges: ClosedProof[] = [];
  if (!closed.length) return ranges;
  const prefix = block.ownerDocument.createRange();
  prefix.selectNodeContents(block);
  const offset = () => Math.min(length, Array.from(collapsedSpaces(prefix.toString()).trimStart()).length);
  for (const proof of closed) {
    const summary = proof.querySelector(':scope > summary');
    if (summary) prefix.setEndAfter(summary);
    else prefix.setEndBefore(proof);
    const start = offset();
    if (start < (ranges.at(-1)?.end ?? 0)) continue;
    prefix.setEndAfter(proof);
    const end = offset();
    if (start < end) ranges.push({proof, start, end});
  }
  return ranges;
}

const visibleLength = (length: number, closed: ClosedProof[]) =>
  closed.reduce((remaining, {start, end}) => remaining - (end - start), length);

/** Record a local block position and a quote that can be restored on a different viewport. */
export function captureReadingAnchor(scroller: HTMLElement, page?: number): ReadingAnchor {
  const pdf = scroller.querySelector<HTMLElement>('[data-reader-pdf-page]');
  if (pdf) return capturePdfReadingAnchor(scroller, pdf, Number(pdf.dataset.readerPdfPage));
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
    const closed = closedProofRanges(block, text.length);
    const length = visibleLength(text.length, closed);
    let local = Math.min(Math.max(0, length - 1), Math.floor(fraction(offset) * length));
    let runStart = 0, runEnd = text.length;
    for (const {start, end} of closed) {
      if (local < start) { runEnd = start; break; }
      local += end - start;
      runStart = end;
    }
    const snippetEnd = Math.min(runEnd, local + 64);
    const before = blocks.slice(0, index < 0 ? blocks.length - 1 : index);
    const start = before.reduce((sum, row) => sum + Array.from(blockText(row)).length + 1, local);
    anchor.quote = {
      exact: text.slice(local, snippetEnd).join(''), prefix: text.slice(Math.max(runStart, local - 24), local).join(''),
      suffix: text.slice(snippetEnd, Math.min(runEnd, snippetEnd + 24)).join(''), start, end: start + snippetEnd - local,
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

type QuotePosition = {block: HTMLElement; local: number; length: number};

function locateReadingQuote(blocks: HTMLElement[], quote: NonNullable<ReadingAnchor['quote']>) {
  let nearest: QuotePosition | undefined, byOffset: QuotePosition | undefined;
  let nearestDistance = Infinity;
  let start = 0;
  for (const block of blocks) {
    const text = blockText(block);
    const length = Array.from(text).length;
    if (quote.start !== undefined && quote.start >= start && quote.start <= start + length) {
      byOffset = {block, local: quote.start - start, length};
    }
    let local = 0, previous = 0;
    for (const index of matchingQuoteOffsets(text, quote)) {
      local += Array.from(text.slice(previous, index)).length;
      previous = index;
      const distance = quote.start === undefined ? 0 : Math.abs(start + local - quote.start);
      if (distance === 0) return {block, local, length};
      if (distance < nearestDistance) {
        nearest = {block, local, length};
        nearestDistance = distance;
      }
    }
    start += length + 1;
  }
  return nearest ?? byOffset;
}

function revealQuote({block, local, length}: QuotePosition) {
  let closed = closedProofRanges(block, length);
  let hidden = closed.find(({start, end}) => local >= start && local < end);
  while (hidden) {
    hidden.proof.open = true;
    closed = closedProofRanges(block, length);
    hidden = closed.find(({start, end}) => local >= start && local < end);
  }
  const before = closed.filter(({end}) => end <= local);
  return {block, relative: visibleLength(local, before) / Math.max(1, visibleLength(length, closed))};
}

export function restoreReadingAnchor(scroller: HTMLElement, anchor: ReadingAnchor) {
  if (anchor.pdfOffset !== undefined) {
    const frame = scroller.querySelector<HTMLElement>('[data-reader-pdf-page="' + anchor.page + '"]');
    if (frame) {
      const bounds = frame.getBoundingClientRect();
      scroller.scrollTop += bounds.top - pdfViewportTop(scroller) + bounds.height * fraction(anchor.pdfOffset);
    }
    // The PDF can finish loading after the text section. Its ready callback
    // restores this anchor against the final page geometry.
    return;
  }
  const blocks = visibleBlocks(scroller);
  const exactBlock = anchor.block ? blocks.find(element => element.dataset.readerBlock === anchor.block) : undefined;
  const local = exactBlock && anchor.fraction > 0 && anchor.fraction < 1 && anchor.offset >= 0
    ? {block: exactBlock, relative: anchor.offset}
    : undefined;
  const quote = anchor.quote && (!local || local.block.querySelector('details'))
    ? locateReadingQuote(blocks, anchor.quote) : undefined;
  const match = quote ? revealQuote(quote) : local;
  if (match) {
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
