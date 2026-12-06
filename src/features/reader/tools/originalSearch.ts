import type {ReaderBlock, ReaderInline} from '../../../reader/doc';
import {plainText} from '../../../reader/doc/document';
import type {ReadingBlocksContent} from '../shared/readingContent';
import type {ReaderBook} from '../shared/readingModel';
import {searchSpans, type ReaderSearchHit} from './search';

function ownText(block: ReaderBlock) {
  switch (block.type) {
    case 'heading': case 'paragraph': return plainText(block.content);
    case 'equation': return block.tex ?? block.text ?? (block.mathml
      ? new DOMParser().parseFromString(block.mathml, 'text/html').body.textContent ?? '' : '');
    case 'code': return block.text;
    case 'theorem': return [block.name ?? block.kind, block.number, block.title].filter(Boolean).join(' ');
    case 'proof': return ['Proof', block.title].filter(Boolean).join(' ');
    case 'figure': return [plainText(block.body ?? []), plainText(block.caption)].join(' ');
    case 'table': return [plainText(block.caption ?? []), ...block.rows.map(row => row.map(plainText).join(' '))].join(' ');
    case 'footnote': return block.number;
    default: return '';
  }
}

function inlineMath(inlines: ReaderInline[]): string[] {
  return inlines.flatMap(inline => {
    if (inline.type === 'math' || inline.type === 'mathml') return [plainText([inline])];
    return 'content' in inline && inline.content ? inlineMath(inline.content) : [];
  });
}

function* searchableBlocks(blocks: ReaderBlock[]): Generator<{block: ReaderBlock; text: string; tex?: boolean}> {
  for (const block of blocks) {
    yield {block, text: ownText(block), tex: block.type === 'equation' ? true : undefined};
    const formulas = block.type === 'heading' || block.type === 'paragraph' ? inlineMath(block.content) :
      block.type === 'figure' ? inlineMath([...(block.body ?? []), ...block.caption]) :
      block.type === 'table' ? inlineMath([...(block.caption ?? []), ...block.rows.flat(2)]) : [];
    for (const text of formulas) yield {block, text, tex: true};
    if (block.type === 'list') {
      for (const items of block.items) yield* searchableBlocks(items);
    } else if ('blocks' in block && block.blocks) yield* searchableBlocks(block.blocks);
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
    for (const {block, text, tex} of searchableBlocks(original.blocks)) {
      const match = searchSpans(text, query, undefined, tex, 1)[0];
      if (!match) continue;
      const start = Math.max(0, match.start - 100), end = Math.min(text.length, match.end + 220);
      hits.push({id: section.id, bookId: book.id, bookTitle: book.title,
        sectionId: section.id, sectionTitle: section.title, layer: 'original', kind: 'section',
        anchor: block.id, page: block.page, quote: text.slice(match.start, match.end),
        snippet: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''), rank: 70});
      break;
    }
  }
  return hits;
}
