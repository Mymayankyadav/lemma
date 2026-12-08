import {searchSpans, type ReaderSearchHit} from './search';

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/(\p{L})-\s+(\p{L})/gu, '$1$2').replace(/\s+/gu, ' ');
}

function context(hit: ReaderSearchHit, query: string) {
  const spans = hit.matchContext ? [] : searchSpans(hit.snippet, query, hit.quote);
  const span = spans[Math.min(hit.occurrence ?? 0, spans.length - 1)];
  const before = normalize(hit.matchContext?.before ?? (span ? hit.snippet.slice(0, span.start) : ''));
  const after = normalize(hit.matchContext?.after ?? (span ? hit.snippet.slice(span.end) : ''));
  const quote = normalize(hit.quote ?? (span ? hit.snippet.slice(span.start, span.end) : query));
  // A partial-word query must not pair "compact" with "compactness".
  const word = (before.match(/[\p{L}\p{N}_]*$/u)?.[0] ?? '') + quote + (after.match(/^[\p{L}\p{N}_]*/u)?.[0] ?? '');
  return {before, after, word};
}

function shared(left: string, right: string, backwards = false) {
  if (backwards) {left = [...left].reverse().join(''); right = [...right].reverse().join('');}
  let length = 0, letters = 0;
  while (length < left.length && length < right.length && left[length] === right[length]) {
    if (/\S/u.test(left[length])) letters++;
    length++;
  }
  return letters;
}

function anchorKey({bookId, sectionId, layer, anchor}: ReaderSearchHit) {
  return JSON.stringify([bookId, sectionId, layer, anchor]);
}

/** Pair duplicate occurrences, keeping label aliases and transcription-only matches. */
export function mergeOriginalOccurrences(ranked: ReaderSearchHit[], query: string) {
  const expandedAnchors = new Set(ranked.filter(hit =>
    (hit.kind === 'section' || hit.kind === 'layer') && hit.anchor && hit.occurrence !== undefined).map(anchorKey));
  const hits = ranked.filter(hit => hit.kind !== 'label' || !hit.anchor || !expandedAnchors.has(anchorKey(hit)));
  const native = hits.filter(hit => hit.layer === 'original' && hit.kind === 'page' && hit.occurrence !== undefined && hit.page);
  if (!native.length) return hits;
  const texts = hits.filter(hit => hit.layer === 'original' && hit.kind === 'section' && hit.occurrence !== undefined && hit.page);
  const byPage = new Map<string, ReaderSearchHit[]>();
  for (const hit of texts) {
    const key = JSON.stringify([hit.bookId, hit.page]);
    const group = byPage.get(key) ?? [];
    group.push(hit);
    byPage.set(key, group);
  }
  const contexts = new Map([...native, ...texts].map(hit => [hit, context(hit, query)]));
  const pairs: {native: ReaderSearchHit; text: ReaderSearchHit; score: number}[] = [];
  for (const original of native) for (const text of byPage.get(JSON.stringify([original.bookId, original.page])) ?? []) {
    const left = contexts.get(original)!, right = contexts.get(text)!;
    if (left.word !== right.word) continue;
    const score = shared(left.before, right.before, true) + shared(left.after, right.after);
    if (score >= 6) pairs.push({native: original, text, score});
  }
  pairs.sort((a, b) => b.score - a.score);
  const used = new Set<ReaderSearchHit>(), duplicates = new Set<ReaderSearchHit>();
  for (const pair of pairs) {
    if (used.has(pair.native) || duplicates.has(pair.text)) continue;
    used.add(pair.native);
    duplicates.add(pair.text);
  }
  return hits.filter(hit => !duplicates.has(hit));
}
