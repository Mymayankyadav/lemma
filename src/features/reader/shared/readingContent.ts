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

export function equationRowAnchor(blockId: string, row: number) {
  return blockId + '-row-' + row;
}

export function locationTarget(sections: ReadonlyMap<string, string>, location: ReaderLocation): ReadingTarget | undefined {
  const sectionId = sections.get(location.sectionId);
  return sectionId ? {
    sectionId,
    anchor: location.row === undefined ? location.blockId : equationRowAnchor(location.blockId, location.row),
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

function* textParts(blocks: ReaderBlock[]) {
  const stack: {block: ReaderBlock; caption?: string}[] = blocks.map(block => ({block})).reverse();
  while (stack.length) {
    const {block, caption} = stack.pop()!;
    yield {block, text: caption ?? blockQuote(block)};
    if (caption !== undefined) continue;
    if (block.type === 'figure' && block.caption.length) stack.push({block, caption: inlineText(block.caption)});
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks ?? [] : [];
    for (let i = children.length - 1; i >= 0; i--) stack.push({block: children[i]});
  }
}

function blockQuote(block: ReaderBlock) {
  if ('content' in block) return inlineText(block.content);
  if (block.type === 'figure') return inlineText(block.body ?? []);
  if (block.type === 'table') return [
    inlineText(block.caption ?? []), ...block.rows.map(row => row.map(inlineText).join(' ')),
  ].join(' ');
  if (block.type === 'equation') return block.text ?? block.tex ?? '';
  if (block.type === 'code') return block.text;
  return 'title' in block ? block.title ?? '' : '';
}

const normalized = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();

type QuoteText = Pick<ReaderQuoteAnchor, 'exact' | 'prefix' | 'suffix'>;

function normalizedQuote({exact, prefix, suffix}: QuoteText): QuoteText {
  return {exact: normalized(exact), prefix: normalized(prefix), suffix: normalized(suffix)};
}

function* quoteOffsets(value: string, {exact, prefix, suffix}: QuoteText) {
  if (!exact) return;
  for (let offset = value.indexOf(exact); offset >= 0; offset = value.indexOf(exact, offset + 1)) {
    const after = offset + exact.length;
    const prefixEnd = value[offset - 1] === ' ' ? offset - 1 : offset;
    const suffixStart = value[after] === ' ' ? after + 1 : after;
    if (value.endsWith(prefix, prefixEnd) && value.startsWith(suffix, suffixStart)) yield offset;
  }
}

export function matchingQuoteOffsets(text: string, quote: ReaderQuoteAnchor) {
  return quoteOffsets(normalized(text), normalizedQuote(quote));
}

export function placeFigures(
  blocks: ReaderBlock[], figures: ReaderFigure[], references: ReadonlyMap<string, ReadingTarget>,
  sectionId: string, includeUnplaced: boolean, localReferences?: ReadonlyMap<string, ReadingTarget>,
) {
  const anchored = new Map<string, ReaderFigure[]>();
  const unplacedFigures: ReaderFigure[] = [];
  if (!figures.length) return {figures: anchored, unplacedFigures};
  const parts = [...textParts(blocks)];
  const byId = new Map(parts.map(({block}) => [block.id, block]));
  for (const {block} of parts) {
    if (block.type !== 'equation') continue;
    block.rows?.forEach((_, row) => {
      const anchor = equationRowAnchor(block.id, row);
      if (!byId.has(anchor)) byId.set(anchor, block);
    });
  }
  let position = 0, index = 0;
  // As for saved reading positions, count Unicode characters in section order
  // with a space between normalized blocks. String searches use UTF-16 indices.
  const spans = parts.flatMap(({block, text: part}) => {
    const text = normalized(part);
    if (!text) return [];
    const start = position;
    const end = start + Array.from(text).length;
    const span = {block, text, start, end, index};
    position = end + 1;
    index += text.length + 1;
    return [span];
  });
  const sectionText = spans.map(span => span.text).join(' ');
  for (const figure of figures) {
    const {exact: hint, start, end, page} = figure.anchor;
    const target = (localReferences && resolveTarget(localReferences, hint)) ?? resolveTarget(references, hint);
    const labeled = target?.sectionId === sectionId ? target.anchor : undefined;
    const onPage = (block?: ReaderBlock): block is ReaderBlock => !!block && (!page || !block.page || block.page === page);
    const labelBlock = labeled ? byId.get(labeled) : undefined;
    const directBlock = byId.get(hint);
    const byLabel = onPage(labelBlock) ? labelBlock.id : onPage(directBlock) ? directBlock.id : undefined;
    const atOffset = start !== undefined && end !== undefined ? spans.find(span =>
      onPage(span.block) && (start === end
        ? start >= span.start && start <= span.end
        : start < span.end && end > span.start)) : undefined;
    const findMatch = (quote: QuoteText) => {
      let i = 0;
      let first: typeof atOffset;
      for (const hit of quoteOffsets(sectionText, quote)) {
        while (spans[i] && hit >= spans[i].index + spans[i].text.length) i++;
        const span = spans[i];
        if (!span || !onPage(span.block)) continue;
        if (!atOffset || span === atOffset) return span;
        first ??= span;
      }
      return first;
    };
    const quote = normalizedQuote(figure.anchor);
    const hasContext = !!(quote.prefix || quote.suffix);
    const exactMatch = findMatch(quote);
    const match = exactMatch ?? (hasContext
      ? findMatch({exact: quote.exact, prefix: '', suffix: ''}) : undefined);
    const byOffset = !quote.exact || match === atOffset ? atOffset?.block.id : undefined;
    const byContext = hasContext ? exactMatch?.block.id : undefined;
    const byPage = includeUnplaced && page ? parts.find(({block}) => block.page === page)?.block.id : undefined;
    const key = byOffset ?? byContext ?? byLabel ?? match?.block.id ?? byPage;
    if (key) {
      const list = anchored.get(key) ?? [];
      list.push(figure);
      anchored.set(key, list);
    } else if (includeUnplaced) unplacedFigures.push(figure);
  }
  return {figures: anchored, unplacedFigures};
}
