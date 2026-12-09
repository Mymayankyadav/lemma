import type {ReaderBlock, ReaderDocument, ReaderInline} from '../../../reader/doc';
import {plainText} from '../../../reader/doc/document';
import {bookReferences, documentBlocks, indexedSectionBlocks, indexOriginal} from '../shared/documentModel';
import type {ReadingBlocksContent} from '../shared/readingContent';
import {indexSections, type ReaderBook, type ReadingLayer} from '../shared/readingModel';
import {isSearchTex, localSearchLabels, numberedHeadingAnchor, searchSpans, taggedEquationAnchor, type ReaderSearchHit, type SearchSpan} from './search';

/** Use the same source and child-section blocks as the mounted reading view. */
export function originalDocumentSearchHits(book: ReaderBook, document: ReaderDocument, query: string, occurrences = false) {
  const first = indexSections(book.sections).contents[0]?.section;
  if (!first) return [];
  const indexed = indexOriginal(document, book.sections);
  const references = bookReferences(book.sections, indexed);
  const content = {references, original: {blocks: [], macros: {}, assets: {}, figures: new Map(), unplacedFigures: []}};
  const originals = new Map<string, {blocks: ReaderBlock[]}>();
  for (const section of book.sections) {
    const blocks = indexedSectionBlocks(indexed, section);
    if (blocks) originals.set(section.id, {blocks});
  }
  return [...localSearchLabels(book, first.id, content, query), ...originalSearchHits(book, originals, query, occurrences)];
}

type MathEdges = {firstMath?: boolean; lastMath?: boolean};
type SearchPart = {block: ReaderBlock; text: string; tex?: boolean; fragment?: boolean} & MathEdges;
type SearchCorpus = {text: string; parts: (SearchPart & SearchSpan)[]};

function inlineText(inlines: ReaderInline[], boundaries: boolean, edges: MathEdges = {}): string {
  if (!boundaries) return plainText(inlines);
  let text = '', lastMath: number | undefined;
  const walk = (items: ReaderInline[]) => {
    for (const inline of items) {
      if ('content' in inline && inline.content) {walk(inline.content); continue;}
      const math = inline.type === 'math' || inline.type === 'mathml';
      // TeX spacing normalization must not combine adjacent math elements.
      if (math && lastMath !== undefined && /^[\s{}$]*$/u.test(text.slice(lastMath))) text += '\0';
      const value = plainText([inline]);
      if (value.replace(/[\s{}$]/gu, '')) {edges.firstMath ??= math; edges.lastMath = math;}
      text += value;
      if (math) lastMath = text.length;
    }
  };
  walk(inlines);
  return text;
}

function ownText(block: ReaderBlock, boundaries: boolean, edges: MathEdges) {
  switch (block.type) {
    case 'heading': case 'paragraph': return inlineText(block.content, boundaries, edges);
    case 'equation': return block.tex ?? block.text ?? (block.mathml
      ? new DOMParser().parseFromString(block.mathml, 'text/html').body.textContent ?? '' : '');
    case 'code': return block.text;
    case 'theorem': return [block.name ?? block.kind, block.number, block.title].filter(Boolean).join(' ');
    case 'proof': return block.title ? 'Proof · ' + block.title : 'Proof';
    case 'figure': return inlineText(block.body ?? [], boundaries, edges);
    case 'table': return inlineText([...(block.caption ?? []), {type: 'text', text: ' '},
      ...block.rows.flatMap(row => row.flatMap(cell => [...cell, {type: 'text' as const, text: ' '}]))], boundaries, edges).trim();
    case 'footnote': return block.number + '.';
    default: return '';
  }
}

function inlineMath(inlines: ReaderInline[]): string[] {
  return inlines.flatMap(inline => {
    if (inline.type === 'math' || inline.type === 'mathml') return [plainText([inline])];
    return 'content' in inline && inline.content ? inlineMath(inline.content) : [];
  });
}

function* searchableBlocks(blocks: ReaderBlock[], boundaries: boolean): Generator<SearchPart> {
  for (const block of blocks) {
    const edges: MathEdges = {};
    const text = ownText(block, boundaries, edges);
    yield {block, text, tex: block.type === 'equation' ? true : undefined, ...edges};
    const formulas = block.type === 'heading' || block.type === 'paragraph' ? inlineMath(block.content) :
      block.type === 'figure' ? inlineMath(block.body ?? []) :
      block.type === 'table' ? inlineMath([...(block.caption ?? []), ...block.rows.flat(2)]) : [];
    for (const text of formulas) yield {block, text, tex: true, fragment: true};
    if (block.type === 'list') {
      for (const items of block.items) yield* searchableBlocks(items, boundaries);
    } else if ('blocks' in block && block.blocks) yield* searchableBlocks(block.blocks, boundaries);
    if (block.type === 'figure') {
      const edges: MathEdges = {};
      const caption = inlineText(block.caption, boundaries, edges);
      yield {block, text: (block.number ? 'Figure ' + block.number + ' · ' : '') + caption, ...edges,
        firstMath: block.number ? false : edges.firstMath};
      for (const text of inlineMath(block.caption)) yield {block, text, tex: true, fragment: true};
    }
  }
}

function appendSearchPart(corpus: SearchCorpus, part: SearchPart, boundaries: boolean) {
  if (part.fragment || !part.text) return;
  const last = corpus.parts.at(-1);
  if (last) corpus.text += boundaries && (part.block.type === 'equation' || last.block.type === 'equation' ||
    part.firstMath && last.lastMath) ? '\0' : ' ';
  const start = corpus.text.length;
  corpus.text += part.text;
  corpus.parts.push({...part, start, end: corpus.text.length});
}

/** Match the visible context of a page quote to a block from the full Original. */
export function originalPageMatcher(page: ReaderDocument, quote: string, cutBefore: boolean, cutAfter: boolean) {
  const boundaries = isSearchTex(quote);
  const corpus: SearchCorpus = {text: '', parts: []};
  for (const part of searchableBlocks(documentBlocks(page), boundaries)) appendSearchPart(corpus, part, boundaries);
  const matches = corpus.parts.filter(({text, tex}) => searchSpans(text, quote, undefined, tex, 1).length);
  if (matches.length > 1) return;
  let first = corpus.parts.indexOf(matches[0]), last = first;
  if (first < 0) {
    const [span, duplicate] = searchSpans(corpus.text, quote, undefined, boundaries, 2);
    if (!span || duplicate) return;
    first = corpus.parts.findIndex(({start, end}) => start <= span.start && span.start < end);
    last = corpus.parts.findIndex(({start, end}) => start < span.end && span.end <= end);
    if (first < 0 || last < first) return;
  }
  const normalize = (text: string) => text.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const evidence = corpus.parts.slice(first, last + 1).map(({block, text}) => ({type: block.type, text: normalize(text)}));
  return function* (blocks: ReaderBlock[]) {
    const parts = [...searchableBlocks(blocks, boundaries)].filter(({text, fragment}) => text && !fragment);
    for (let start = 0; start + evidence.length <= parts.length; start++) {
      const matched = evidence.every(({type, text}, index) => {
        const part = parts[start + index];
        if (part.block.type !== type) return false;
        const actual = normalize(part.text);
        const before = cutBefore && first + index === 0;
        const after = cutAfter && first + index === corpus.parts.length - 1;
        if (before && after) return actual.includes(text);
        if (before) return actual.endsWith(text);
        if (after) return actual.startsWith(text);
        return actual === text;
      });
      if (matched) yield parts[start].block.id;
    }
  };
}

/** Search the same parsed originals that the reading surface displays. */
export function originalSearchHits(
  book: ReaderBook, originals: ReadonlyMap<string, Pick<ReadingBlocksContent, 'blocks'>>, query: string, occurrences = false,
): ReaderSearchHit[] {
  const hits: ReaderSearchHit[] = [];
  const boundaries = isSearchTex(query);
  for (const section of book.sections) {
    const original = originals.get(section.id);
    if (!original) continue;
    const tag = taggedEquationAnchor(original.blocks, query) ?? numberedHeadingAnchor(original.blocks, query);
    if (tag) {
      hits.push({id: ['label', section.id, 'original', tag].join(':'), bookId: book.id, bookTitle: book.title,
        sectionId: section.id, sectionTitle: section.title, layer: 'original', kind: 'label',
        anchor: tag, snippet: query, quote: query, rank: 121});
      continue;
    }
    if (occurrences) {
      hits.push(...readingFindHits(book, section.id, 'original', original.blocks, query));
      continue;
    }
    const corpus: SearchCorpus = {text: '', parts: []};
    let found: {block: ReaderBlock; text: string; match: SearchSpan} | undefined;
    for (const part of searchableBlocks(original.blocks, boundaries)) {
      const {block, text, tex} = part;
      const match = searchSpans(text, query, undefined, tex, 1)[0];
      if (match) {found = {block, text, match}; break;}
      appendSearchPart(corpus, part, boundaries);
    }
    if (!found) {
      const match = searchSpans(corpus.text, query, undefined, boundaries, 1)[0];
      const block = match && corpus.parts.find(part => part.start <= match.start && part.end > match.start)?.block;
      if (match && block) found = {block, text: corpus.text, match};
    }
    if (!found) continue;
    const {block, text, match} = found;
    const start = Math.max(0, match.start - 100), end = Math.min(text.length, match.end + 220);
    hits.push({id: section.id, bookId: book.id, bookTitle: book.title,
      sectionId: section.id, sectionTitle: section.title, layer: 'original', kind: 'section',
      anchor: block.id, page: block.page, quote: text.slice(match.start, match.end),
      snippet: (start ? '…' : '') + text.slice(start, end).replace(/\0/g, ' ') + (end < text.length ? '…' : ''), rank: 70});
  }
  return hits;
}

/** Enumerate occurrences before a section mounts, using its actual reading blocks. */
export function readingFindHits(book: ReaderBook, sectionId: string, layer: ReadingLayer, blocks: ReaderBlock[], query: string): ReaderSearchHit[] {
  const section = book.sections.find(row => row.id === sectionId);
  if (!section) return [];
  const boundaries = isSearchTex(query);
  const corpus: SearchCorpus = {text: '', parts: []};
  for (const part of searchableBlocks(blocks, boundaries)) appendSearchPart(corpus, part, boundaries);
  const offsets = new Map<string, number>();
  return searchSpans(corpus.text, query, undefined, boundaries).flatMap(match => {
    const part = corpus.parts.find(item => item.start <= match.start && item.end > match.start);
    if (!part) return [];
    const anchor = part.block.id;
    const occurrence = offsets.get(anchor) ?? 0;
    offsets.set(anchor, occurrence + 1);
    const start = Math.max(0, match.start - 70), end = Math.min(corpus.text.length, match.end + 110);
    return [{id: ['find', sectionId, layer, anchor, occurrence].join(':'), bookId: book.id, bookTitle: book.title,
      sectionId, sectionTitle: section.title, layer, kind: layer === 'original' ? 'section' as const : 'layer' as const,
      anchor, occurrence, page: part.block.page, quote: corpus.text.slice(match.start, match.end),
      matchContext: {before: corpus.text.slice(Math.max(0, match.start - 80), match.start), after: corpus.text.slice(match.end, match.end + 80)},
      snippet: corpus.text.slice(start, end).replace(/\0/g, ' '), rank: 85}];
  });
}
