import type {SectionContent} from '../shared/readingContent';
import type {ReaderBook, ReadingLayer, ReadingTarget} from '../shared/readingModel';
import type {ReaderBlock} from '../../../reader/doc';
import {plainText} from '../../../reader/doc/document';
import {normalizedGroups} from './normalizedGroups';

export const SEARCH_QUERY_LIMIT = 240;
export const SEARCH_PAGE_SIZE = 30;
export type SearchKind = 'label' | 'section' | 'layer' | 'page' | 'answer';
export type ReaderSearchHit = ReadingTarget & {
  id: string;
  bookId: string;
  bookTitle: string;
  sectionTitle: string;
  layer: ReadingLayer;
  kind: SearchKind;
  snippet: string;
  excerpt?: string;
  quote?: string;
  occurrence?: number;
  matchContext?: {before: string; after: string};
  rank: number;
};

export type ReaderSearchFocus = {hit: ReaderSearchHit; query: string};
export type ReaderFindSession = {query: string; scope: 'book' | 'library'; bookId: string; sourceVersion?: number; hitKey: string};

export function readerSearchHitKey(hit: ReaderSearchHit) {
  return JSON.stringify([hit.bookId, hit.kind, hit.id]);
}

export function isGeneratedSearchHit(hit: ReaderSearchHit) {
  return hit.kind === 'answer' || hit.layer !== 'original';
}

export type SearchSpan = {start: number; end: number};

type PdfTextRun = {str: string; hasEOL?: boolean};
type PdfSearchText = {text: string; runs: (SearchSpan & {index: number})[]};
type PdfTextPoint = {run: number; offset: number};
type PdfTextMatch = {text: string; span: SearchSpan; first: PdfTextPoint; last: PdfTextPoint};

export function pdfSearchTexts(items: readonly PdfTextRun[]): PdfSearchText[] {
  // Font runs can split either words or spaces. Physical line breaks survive both views.
  return [' ', ''].map(gap => {
    let text = '';
    const runs = items.map(({str, hasEOL}, index) => {
      const start = text.length;
      text += str + (hasEOL ? '\n' : gap);
      return {index, start, end: start + str.length};
    });
    return {text, runs};
  });
}

export function pdfTextMatches(texts: readonly PdfSearchText[], query: string): PdfTextMatch[] {
  const distinct = new Map<string, PdfTextMatch>();
  for (const {text, runs} of texts) for (const span of searchSpans(text, query)) {
    const start = runs.find(run => span.start >= run.start && span.start < run.end);
    const end = runs.find(run => span.end > run.start && span.end <= run.end);
    if (!start || !end) continue;
    const first = {run: start.index, offset: span.start - start.start};
    const last = {run: end.index, offset: span.end - end.start};
    const key = `${first.run}:${first.offset}:${last.run}:${last.offset}`;
    // Prefer the spaced view for duplicate quotes, but keep matches unique to the joined view.
    if (!distinct.has(key)) distinct.set(key, {text, span, first, last});
  }
  return [...distinct.values()].sort((a, b) => a.first.run - b.first.run || a.first.offset - b.first.offset ||
    a.last.run - b.last.run || a.last.offset - b.last.offset);
}

function unwrappedTex(query: string) {
  const trimmed = query.trim();
  if ((trimmed.startsWith('\\(') && trimmed.endsWith('\\)')) ||
      (trimmed.startsWith('\\[') && trimmed.endsWith('\\]'))) return trimmed.slice(2, -2);
  return trimmed;
}

export function normalizeSearchTex(query: string) {
  return unwrappedTex(query).replace(/[\s{}$]+/gu, '');
}

export function isSearchTex(query: string) {
  return /[\\^_={}+$*/<>]/u.test(query) || query.includes('-') &&
    /^\s*\(?\s*-?\s*(?:\p{L}|\d+(?:\.\d+)?)\s*(?:-\s*(?:\p{L}|\d+(?:\.\d+)?)\s*)*\)?\s*$/u.test(query);
}

function normalizedLabel(value: string) {
  const label = value.normalize('NFC').trim().replace(/^#/, '').replace(/\s+/gu, ' ').toLowerCase();
  const equation = /^(?:equation\s+|eq\.?\s+)?\(\s*([\p{L}\p{N}.]+)\s*\)$/u.exec(label) ??
    /^(?:equation|eq\.?)\s+([\p{L}\p{N}.]+)$/u.exec(label);
  if (equation) return '(' + equation[1] + ')';
  return label.replace(/^fig\.?\s+/u, 'figure ').replace(/^§\s*/u, '§');
}

export function isReaderLabelQuery(query: string) {
  const label = normalizedLabel(query);
  return /^(?:\([\p{L}\p{N}.]+\)|(?:[\p{L}][\p{L} .-]*\s+|§)[\p{L}]?\d+(?:\.\d+)*[\p{L}]?|[\p{L}][\w-]*:[\p{L}\p{N}_./:-]+)$/u.test(label);
}

export function isPdfDeclarationLabelQuery(query: string) {
  return /^(?:(?:theorem|definition|lemma|proposition|corollary|example|exercise|remark|figure)\s+\d+(?:\.\d+)*|\(\d+(?:\.\d+)*[a-z]?\))$/u.test(normalizedLabel(query));
}

/** Printed Markdown headings have slug references rather than printed-label aliases. */
export function numberedHeadingAnchor(blocks: readonly ReaderBlock[], query: string): string | undefined {
  const label = normalizedLabel(query);
  if (!isReaderLabelQuery(query) || label.includes(':') || !/\p{N}/u.test(label)) return;
  for (const block of blocks) {
    if (block.type === 'heading') {
      const text = plainText(block.content).trim();
      const printed = text.match(/^(?:(?:(?:equation|eq\.?)\s+)?\(\s*[\p{L}\p{N}.]+\s*\)|(?:[\p{L}][\p{L} .-]*\s+|§\s*)[\p{L}]?\d+(?:\.\d+)*[\p{L}]?)(?=$|[\s:.,–—-])/iu)?.[0] ?? text;
      if (normalizedLabel(printed) === label) return block.id;
    }
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks : undefined;
    const nested = children && numberedHeadingAnchor(children, query);
    if (nested) return nested;
  }
}

export function labelTarget(names: ReadonlyMap<string, ReadingTarget>, query: string) {
  const key = normalizedLabel(query);
  if (!key) return;
  const exact = names.get(query.trim().replace(/^#/, ''));
  if (exact) return exact;
  for (const [label, target] of names) {
    if (normalizedLabel(label) === key) return target;
  }
}

/** Markdown keeps printed equation tags in TeX instead of its reference index. */
export function taggedEquationAnchor(blocks: readonly ReaderBlock[], query: string): string | undefined {
  const requested = normalizedLabel(query).replace(/^\((.*)\)$/u, '$1');
  for (const block of blocks) {
    if (block.type === 'equation' && block.tex) {
      for (const tag of block.tex.matchAll(/(?<!\\)(?:\\\\)*\\tag\*?\s*\{\s*([\p{L}\p{N}.]+)\s*\}/gu)) {
        if (tag[1].toLowerCase() === requested) return block.id;
      }
    }
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks : undefined;
    const nested = children && taggedEquationAnchor(children, query);
    if (nested) return nested;
  }
}

export function localSearchLabels(book: ReaderBook, sectionId: string, content: SectionContent | undefined, query: string) {
  if (!content) return [];
  const layers = [
    ['original', content.original.localReferences ?? content.references],
    ['explained', content.explained?.localReferences],
    ['crash', content.crash?.localReferences],
  ] as const;
  const hits: ReaderSearchHit[] = [];
  for (const [layer, references] of layers) {
    const tag = taggedEquationAnchor(content[layer]?.blocks ?? [], query) ?? numberedHeadingAnchor(content[layer]?.blocks ?? [], query);
    const indexed = (references && labelTarget(references.names, query)) ??
      (layer === 'original' ? labelTarget(content.references.names, query) : undefined);
    const target = tag && !indexed?.anchor ? {sectionId, anchor: tag} : indexed;
    // OCR's heuristic reference index keeps the first duplicate, including a
    // sentence mention. The owner-bound page scan verifies declarations.
    if (book.pdf && layer === 'original' && !content.original.localReferences && target?.anchor && isPdfDeclarationLabelQuery(query)) continue;
    const section = book.sections.find(row => row.id === target?.sectionId);
    if (!target || !section) continue;
    const isPersistedAlias = !target.anchor && [section.title, section.anchor].every(value =>
      !value || normalizedLabel(value) !== normalizedLabel(query));
    if (isPersistedAlias && !isReaderLabelQuery(query)) continue;
    hits.push({
      ...target,
      id: ['label', section.id, layer, target.anchor ?? ''].join(':'),
      bookId: book.id, bookTitle: book.title, sectionTitle: section.title,
      layer, kind: 'label', snippet: query, quote: query, rank: section.id === sectionId ? 120 : 119,
    });
  }
  return hits;
}

export function rankedSearchHits(hits: readonly ReaderSearchHit[]) {
  const unique = new Map<string, ReaderSearchHit>();
  const targets = new Set<string>();
  for (const hit of [...hits].sort((a, b) => b.rank - a.rank)) {
    const id = readerSearchHitKey(hit);
    const label = JSON.stringify([hit.bookId, hit.sectionId, hit.layer]);
    if (unique.has(id) || (hit.kind === 'label' && targets.has(label))) continue;
    if (hit.kind === 'label') targets.add(label);
    unique.set(id, hit);
  }
  return [...unique.values()];
}

export function groupSearchHits(hits: readonly ReaderSearchHit[]) {
  const sections = new Map<string, {key: string; bookTitle: string; sectionTitle: string; hits: ReaderSearchHit[]}>();
  for (const hit of rankedSearchHits(hits)) {
    const key = JSON.stringify([hit.bookId, hit.sectionId]);
    let group = sections.get(key);
    if (!group) {
      group = {key, bookTitle: hit.bookTitle, sectionTitle: hit.sectionTitle, hits: []};
      sections.set(key, group);
    }
    group.hits.push(hit);
  }
  return [...sections.values()];
}

export function searchSpans(value: string, query: string, quote?: string, tex = isSearchTex(query), limit = 1000): SearchSpan[] {
  const boundaries = new Set<number>();
  const canonical = tex ? value : value.normalize('NFC');
  const normalized = tex ? value.replace(/[\s{}$]+/gu, (gap, offset: number) => {
    // Keep a boundary between dollar-delimited formulas, including raw code.
    if (gap.indexOf('$') !== gap.lastIndexOf('$')) {
      boundaries.add(offset + gap.indexOf('$'));
      return '\0';
    }
    return '';
  }) : canonical.replace(/\s+/gu, ' ').toLowerCase();
  for (const term of new Set([query, quote ?? ''])) {
    const needle = tex ? normalizeSearchTex(term) : term.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
    if (!needle) continue;
    const matches: SearchSpan[] = [];
    for (let start = normalized.indexOf(needle); start >= 0 && matches.length < limit; start = normalized.indexOf(needle, start + needle.length)) {
      matches.push({start, end: start + needle.length});
    }
    if (!matches.length) continue;
    // Translate just the matched boundaries. A chapter-sized source needs no
    // per-character source map, even when whitespace or braces are removed.
    const mapped: SearchSpan[] = [];
    let at = 0, index = 0, begin = -1;
    const groups = canonical === value ? value.matchAll(/\s+|[^\s]/gu) : normalizedGroups(value);
    for (const group of groups) {
      const raw = group[0];
      const nfc = canonical === value ? raw : raw.normalize('NFC');
      const part = tex ? boundaries.has(group.index) ? '\0' : raw.replace(/[\s{}$]+/gu, '') : /^\s/u.test(raw) ? ' ' : nfc.toLowerCase();
      const after = at + part.length;
      while (matches[index] && after > matches[index].start && part) {
        const start = Math.max(0, matches[index].start - at);
        const end = Math.min(part.length, matches[index].end - at);
        let rawStart = 0, rawEnd = raw.length;
        if (!tex && (start > 0 || end < part.length)) {
          if (nfc === raw && part.length === raw.length) {
            rawStart = start;
            rawEnd = end;
          } else {
            ({start: rawStart, end: rawEnd} = partialSourceSpan(raw, part, start, end));
          }
        }
        if (begin < 0) begin = group.index + rawStart;
        if (after < matches[index].end) break;
        mapped.push({start: begin, end: group.index + rawEnd});
        begin = -1;
        index++;
      }
      if (index === matches.length) break;
      at = after;
    }
    return mapped;
  }
  return [];
}

// NFC can compose, expand or reorder characters within a single grapheme.
// Identical decomposed marks keep their occurrence order, even when other
// marks move. Map only the requested part of this changed grapheme.
function partialSourceSpan(raw: string, folded: string, start: number, end: number): SearchSpan {
  const counts = new Map<string, {skip: number; take: number}>();
  for (const letter of folded.slice(start, end).normalize('NFD')) {
    const count = counts.get(letter) ?? {skip: 0, take: 0};
    count.take++;
    counts.set(letter, count);
  }
  for (const letter of folded.slice(0, start).normalize('NFD')) {
    const count = counts.get(letter);
    if (count) count.skip++;
  }
  let offset = 0, first = raw.length, last = 0;
  for (const point of raw) {
    for (const letter of point.toLowerCase().normalize('NFD')) {
      const count = counts.get(letter);
      if (count?.skip) count.skip--;
      else if (count?.take) {
        count.take--;
        first = Math.min(first, offset);
        last = offset + point.length;
      }
    }
    offset += point.length;
  }
  return last ? {start: first, end: last} : {start: 0, end: raw.length};
}
