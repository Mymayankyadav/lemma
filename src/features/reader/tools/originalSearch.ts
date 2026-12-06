import type {ReaderBlock, ReaderInline} from '../../../reader/doc';
import {plainText} from '../../../reader/doc/document';
import type {ReadingBlocksContent} from '../shared/readingContent';
import type {ReaderBook} from '../shared/readingModel';
import {numberedHeadingAnchor, searchSpans, taggedEquationAnchor, type ReaderSearchHit, type SearchSpan} from './search';

function ownText(block: ReaderBlock) {
  switch (block.type) {
    case 'heading': case 'paragraph': return plainText(block.content);
    case 'equation': return block.tex ?? block.text ?? (block.mathml
      ? new DOMParser().parseFromString(block.mathml, 'text/html').body.textContent ?? '' : '');
    case 'code': return block.text;
    case 'theorem': return [block.name ?? block.kind, block.number, block.title].filter(Boolean).join(' ');
    case 'proof': return block.title ? 'Proof · ' + block.title : 'Proof';
    case 'figure': return plainText(block.body ?? []);
    case 'table': return [plainText(block.caption ?? []), ...block.rows.map(row => row.map(plainText).join(' '))].join(' ');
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

function* searchableBlocks(blocks: ReaderBlock[]): Generator<{block: ReaderBlock; text: string; tex?: boolean; fragment?: boolean}> {
  for (const block of blocks) {
    yield {block, text: ownText(block), tex: block.type === 'equation' ? true : undefined};
    const formulas = block.type === 'heading' || block.type === 'paragraph' ? inlineMath(block.content) :
      block.type === 'figure' ? inlineMath(block.body ?? []) :
      block.type === 'table' ? inlineMath([...(block.caption ?? []), ...block.rows.flat(2)]) : [];
    for (const text of formulas) yield {block, text, tex: true, fragment: true};
    if (block.type === 'list') {
      for (const items of block.items) yield* searchableBlocks(items);
    } else if ('blocks' in block && block.blocks) yield* searchableBlocks(block.blocks);
    if (block.type === 'figure') {
      yield {block, text: (block.number ? 'Figure ' + block.number + ' · ' : '') + plainText(block.caption)};
      for (const text of inlineMath(block.caption)) yield {block, text, tex: true, fragment: true};
    }
  }
}

/** Search the same parsed originals that the reading surface displays. */
export function originalSearchHits(
  book: ReaderBook, originals: ReadonlyMap<string, Pick<ReadingBlocksContent, 'blocks'>>, query: string,
): ReaderSearchHit[] {
  const hits: ReaderSearchHit[] = [];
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
    const parts: {block: ReaderBlock; start: number; end: number}[] = [];
    let found: {block: ReaderBlock; text: string; match: SearchSpan} | undefined;
    for (const {block, text, tex, fragment} of searchableBlocks(original.blocks)) {
      const match = searchSpans(text, query, undefined, tex, 1)[0];
      if (match) {found = {block, text, match}; break;}
      if (!fragment && text) {
        if (corpus) corpus += ' ';
        const start = corpus.length;
        corpus += text;
        parts.push({block, start, end: corpus.length});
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
      snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''), rank: 70});
  }
  return hits;
}
