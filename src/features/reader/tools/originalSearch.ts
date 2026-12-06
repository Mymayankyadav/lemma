import type {ReaderBlock, ReaderDocument, ReaderInline} from '../../../reader/doc';
import {plainText} from '../../../reader/doc/document';
import {bookReferences, indexedSectionBlocks, indexOriginal} from '../shared/documentModel';
import type {ReadingBlocksContent} from '../shared/readingContent';
import {indexSections, type ReaderBook} from '../shared/readingModel';
import {isSearchTex, localSearchLabels, numberedHeadingAnchor, searchSpans, taggedEquationAnchor, type ReaderSearchHit, type SearchSpan} from './search';

/** Use the same source and child-section blocks as the mounted reading view. */
export function originalDocumentSearchHits(book: ReaderBook, document: ReaderDocument, query: string) {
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
  return [...localSearchLabels(book, first.id, content, query), ...originalSearchHits(book, originals, query)];
}

type MathEdges = {firstMath?: boolean; lastMath?: boolean};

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

function* searchableBlocks(blocks: ReaderBlock[], boundaries: boolean): Generator<{block: ReaderBlock; text: string; tex?: boolean; fragment?: boolean} & MathEdges> {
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

/** Search the same parsed originals that the reading surface displays. */
export function originalSearchHits(
  book: ReaderBook, originals: ReadonlyMap<string, Pick<ReadingBlocksContent, 'blocks'>>, query: string,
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
    let corpus = '';
    const parts: {block: ReaderBlock; start: number; end: number; lastMath?: boolean}[] = [];
    let found: {block: ReaderBlock; text: string; match: SearchSpan} | undefined;
    for (const {block, text, tex, fragment, firstMath, lastMath} of searchableBlocks(original.blocks, boundaries)) {
      const match = searchSpans(text, query, undefined, tex, 1)[0];
      if (match) {found = {block, text, match}; break;}
      if (!fragment && text) {
        if (corpus) corpus += boundaries && (block.type === 'equation' || parts.at(-1)?.block.type === 'equation' ||
          firstMath && parts.at(-1)?.lastMath) ? '\0' : ' ';
        const start = corpus.length;
        corpus += text;
        parts.push({block, start, end: corpus.length, lastMath});
      }
    }
    if (!found) {
      const match = searchSpans(corpus, query, undefined, undefined, 1)[0];
      const block = match && parts.find(part => part.start <= match.start && part.end > match.start)?.block;
      if (match && block) found = {block, text: corpus, match};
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
