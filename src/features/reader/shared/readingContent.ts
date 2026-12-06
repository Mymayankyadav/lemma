import type {ReaderBlock, ReaderDocument, ReaderInline, ReaderLocation} from '../../../reader/doc';
import type {ReaderFigure, ReaderQuoteAnchor} from '../../../data/reader';
import type {ReadingTarget} from './readingModel';

export type Citation = ReadingTarget & {label: string};
export type ReadingBlocksContent = {
  blocks: ReaderBlock[];
  macros: ReaderDocument['macros'];
  assets: ReaderDocument['assets'];
  figures: ReadonlyMap<string, ReaderFigure[]>;
  unplacedFigures: ReaderFigure[];
  localReferences?: ReadingReferences;
};

export type WrittenLayer = ReadingBlocksContent & {
  claude: boolean;
  writtenAt: string | null;
  stale: boolean;
  citations: Citation[];
};

export type ReadingReferences = {
  names: ReadonlyMap<string, ReadingTarget>;
  sections: ReadonlyMap<string, string>;
};

export type SectionContent = {
  original: ReadingBlocksContent;
  references: ReadingReferences;
  explained?: WrittenLayer;
  crash?: WrittenLayer;
};

export function locationTarget(sections: ReadonlyMap<string, string>, location: ReaderLocation): ReadingTarget | undefined {
  const sectionId = sections.get(location.sectionId);
  return sectionId ? {
    sectionId,
    anchor: location.row === undefined ? location.blockId : location.blockId + '-row-' + location.row,
  } : undefined;
}

export function resolveTarget(references: ReadonlyMap<string, ReadingTarget>, value: string) {
  const key = value.replace(/^#/, '');
  try { return references.get(decodeURIComponent(key)) ?? references.get(key); }
  catch { return references.get(key); }
}

function inlineText(inlines: ReaderInline[]): string {
  return inlines.map(inline => {
    if ('content' in inline && inline.content) return inlineText(inline.content);
    if ('text' in inline && inline.text !== undefined) return inline.text;
    return inline.type === 'math' ? inline.tex : '';
  }).join('');
}

export function flattenBlocks(blocks: ReaderBlock[]): ReaderBlock[] {
  const ordered: ReaderBlock[] = [];
  const stack = blocks.slice().reverse();
  while (stack.length) {
    const block = stack.pop()!;
    ordered.push(block);
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks ?? [] : [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return ordered;
}

function blockQuote(block: ReaderBlock) {
  if ('content' in block) return inlineText(block.content);
  if (block.type === 'figure') return inlineText(block.caption);
  if (block.type === 'table') return block.rows.map(row => row.map(inlineText).join(' ')).join(' ');
  if (block.type === 'equation') return block.text ?? block.tex ?? '';
  if (block.type === 'code') return block.text;
  return 'title' in block ? block.title ?? '' : '';
}

const normalized = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

export function quoteMatch(text: string, quote: ReaderQuoteAnchor) {
  const value = normalized(text), exact = normalized(quote.exact);
  if (!exact) return -1;
  const prefix = normalized(quote.prefix), suffix = normalized(quote.suffix);
  let offset = value.indexOf(exact);
  while (offset >= 0) {
    if ((!prefix || value.slice(0, offset).trimEnd().endsWith(prefix)) &&
      (!suffix || value.slice(offset + exact.length).trimStart().startsWith(suffix))) return offset;
    offset = value.indexOf(exact, offset + 1);
  }
  return -1;
}

export function placeFigures(
  blocks: ReaderBlock[], figures: ReaderFigure[], references: ReadonlyMap<string, ReadingTarget>,
  sectionId: string, includeUnplaced: boolean,
) {
  const anchored = new Map<string, ReaderFigure[]>();
  const unplacedFigures: ReaderFigure[] = [];
  if (!figures.length) return {figures: anchored, unplacedFigures};
  const ordered = flattenBlocks(blocks);
  const byId = new Map(ordered.map(block => [block.id, block]));
  let position = 0;
  // As for saved reading positions, count Unicode characters in section order
  // with a space between normalized blocks of text.
  const spans = ordered.map(block => {
    const text = normalized(blockQuote(block));
    const start = position;
    const end = start + Array.from(text).length;
    if (text) position = end + 1;
    return {block, text, start, end};
  });
  for (const figure of figures) {
    const {exact: hint, start, end, page} = figure.anchor;
    const target = resolveTarget(references, hint);
    const labeled = target?.sectionId === sectionId ? target.anchor : undefined;
    const onPage = (block?: ReaderBlock) => !!block && (!page || !block.page || block.page === page);
    const byLabel = labeled && onPage(byId.get(labeled)) ? labeled : onPage(byId.get(hint)) ? hint : undefined;
    const atOffset = start !== undefined && end !== undefined ? spans.find(span =>
      span.text && onPage(span.block) && (start === end
        ? start >= span.start && start <= span.end
        : start < span.end && end > span.start)) : undefined;
    const findMatch = (matches: (text: string) => boolean) =>
      atOffset && matches(atOffset.text) ? atOffset : spans.find(span => onPage(span.block) && matches(span.text));
    const quote = normalized(hint);
    const match = quote
      ? findMatch(text => quoteMatch(text, figure.anchor) >= 0) ?? findMatch(text => text.includes(quote))
      : undefined;
    const byOffset = !quote || match === atOffset ? atOffset?.block.id : undefined;
    const byPage = includeUnplaced && page ? ordered.find(block => block.page === page)?.id : undefined;
    const key = byOffset ?? byLabel ?? match?.block.id ?? byPage;
    if (key) {
      const list = anchored.get(key) ?? [];
      list.push(figure);
      anchored.set(key, list);
    } else if (includeUnplaced) unplacedFigures.push(figure);
  }
  return {figures: anchored, unplacedFigures};
}
