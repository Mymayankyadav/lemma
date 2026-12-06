import type {ReaderQuoteAnchor} from '../../../data/reader';

export const maxQuoteLength = 500;
const contextLength = 64;

export const normalizeMarkText = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** `from` and `to` are UTF-16 offsets in normalized text. Saved offsets count Unicode characters. */
export function quoteAnchor(text: string, from: number, to: number, page?: number): ReaderQuoteAnchor {
  let start = 0;
  for (const _character of text.slice(0, from)) start++;
  const before = Array.from(text.slice(Math.max(0, from - contextLength * 2), from));
  const exact = text.slice(from, to);
  return {
    exact, prefix: before.slice(-contextLength).join(''),
    suffix: Array.from(text.slice(to, to + contextLength * 2)).slice(0, contextLength).join(''),
    start, end: start + Array.from(exact).length,
    ...(page === undefined ? {} : {page}),
  };
}

export type MarkFragment = {page: number; anchor: ReaderQuoteAnchor; atStart: boolean; atEnd: boolean};

/** Keep a verified cross-page quotation paintable without crossing a physical DOM range. */
export function markPageFragments(text: string, from: number, to: number,
  spans: readonly {page?: number; from: number; to: number}[]): MarkFragment[] | undefined {
  const pages: {page?: number; from: number; to: number}[] = [];
  for (const span of spans) {
    const previous = pages.at(-1);
    if (previous && previous.page === span.page) previous.to = span.to;
    else pages.push({...span});
  }
  const touched = pages.filter(span => span.to > span.from && span.to > from && span.from < to);
  if (!touched.length || touched.some((span, i) => !Number.isSafeInteger(span.page) || !span.page ||
      i > 0 && span.page !== touched[i - 1].page! + 1)) return;
  if (touched.length === 1) return [];
  return touched.flatMap(span => {
    const body = text.slice(span.from, span.to);
    const start = Math.max(from, span.from) - span.from, end = Math.min(to, span.to) - span.from;
    if (!body.slice(start, end).trim()) return [];
    return [{page: span.page!, anchor: quoteAnchor(body, start, end, span.page),
      atStart: start === 0, atEnd: end === body.length}];
  });
}

export type QuoteMatch = {status: 'found'; from: number; to: number} | {status: 'missing' | 'ambiguous' | 'location'};

export function matchesMarkContext(text: string, anchor: ReaderQuoteAnchor, from: number, to: number) {
  const prefix = normalizeMarkText(anchor.prefix), suffix = normalizeMarkText(anchor.suffix);
  if (!prefix && !suffix) return false;
  return contextScore(text, prefix, suffix, from, to) === prefix.length + suffix.length;
}

export function markContextScore(text: string, anchor: ReaderQuoteAnchor, from: number, to: number) {
  return contextScore(text, normalizeMarkText(anchor.prefix), normalizeMarkText(anchor.suffix), from, to);
}

function contextScore(text: string, prefix: string, suffix: string, from: number, to: number) {
  const before = text.slice(Math.max(0, from - prefix.length - 1), from).trimEnd();
  const after = text.slice(to, to + suffix.length + 1).trimStart();
  return matchingContext(before, prefix, true) + matchingContext(after, suffix, false);
}

function matchingContext(actual: string, saved: string, backwards: boolean) {
  if (!saved) return 0;
  let matched = 0;
  while (matched < Math.min(actual.length, saved.length)) {
    const actualIndex = backwards ? actual.length - 1 - matched : matched;
    const savedIndex = backwards ? saved.length - 1 - matched : matched;
    if (actual[actualIndex] !== saved[savedIndex]) break;
    matched++;
  }
  return matched;
}

/** Match the quote first. Offsets only distinguish exact ties when the saved context still agrees. */
export function findMarkQuote(text: string, anchor: ReaderQuoteAnchor, preferred?: {from: number; to: number; localOffsets?: boolean}): QuoteMatch {
  const exact = normalizeMarkText(anchor.exact);
  if (!exact) return {status: 'location'};
  const prefix = normalizeMarkText(anchor.prefix), suffix = normalizeMarkText(anchor.suffix);
  const word = /[\p{L}\p{N}\p{M}_]/u;
  const first = Array.from(exact)[0], last = Array.from(exact).at(-1)!;
  const wordStart = word.test(first) && !word.test(Array.from(anchor.prefix.normalize('NFC')).at(-1) ?? '');
  const wordEnd = word.test(last) && !word.test(Array.from(anchor.suffix.normalize('NFC'))[0] ?? '');
  let savedOffset = preferred?.localOffsets ? preferred.from : 0, count = 0;
  if (anchor.start !== undefined) {
    for (const character of text.slice(savedOffset)) {
      if (count++ >= anchor.start) break;
      savedOffset += character.length;
    }
  }
  let best = -1, bestScore = -1, ties = 0, atSavedOffset = -1, preferredAt = -1, preferredTies = 0;
  for (let at = text.indexOf(exact); at !== -1; at = text.indexOf(exact, at + 1)) {
    const after = at + exact.length;
    const beforeCharacter = text.slice(Math.max(0, at - 2), at).match(/.$/u)?.[0] ?? '';
    const afterCharacter = text.slice(after, after + 2).match(/^./u)?.[0] ?? '';
    if (wordStart && word.test(beforeCharacter) || wordEnd && word.test(afterCharacter)) continue;
    const score = contextScore(text, prefix, suffix, at, after);
    if (score < bestScore) continue;
    if (score > bestScore) {
      best = at;
      bestScore = score;
      ties = 0;
      atSavedOffset = -1;
      preferredAt = -1;
      preferredTies = 0;
    }
    ties++;
    if (preferred && at >= preferred.from && after <= preferred.to) {
      preferredAt = at;
      preferredTies++;
    }
    // Compare the recorded code point offset only once a candidate matches all its context.
    if (score > 0 && score === prefix.length + suffix.length && anchor.start !== undefined &&
        at === savedOffset && (!preferred || at >= preferred.from && after <= preferred.to)) {
      atSavedOffset = at;
    }
  }
  if (!ties) return {status: 'missing'};
  if (ties > 1 && preferredTies === 1) return {status: 'found', from: preferredAt, to: preferredAt + exact.length};
  if (ties > 1 && atSavedOffset < 0) return {status: 'ambiguous'};
  const from = ties > 1 ? atSavedOffset : best;
  return {status: 'found', from, to: from + exact.length};
}
