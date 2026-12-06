import type {ReaderBlock} from '../../../reader/doc';
import {equationRowAnchor, type ReadingBlocksContent, type SectionContent} from '../shared/readingContent';
import type {ReadingLayer, ReadingTarget} from '../shared/readingModel';

export type OpenReaderPeek = (target: ReadingTarget, layer: ReadingLayer, trigger: HTMLAnchorElement) => boolean;

function referenceBlock(blocks: ReaderBlock[], anchor: string) {
  const pending = blocks.slice().reverse();
  let equation: ReaderBlock | undefined;
  while (pending.length) {
    const block = pending.pop()!;
    if (block.id === anchor) return block;
    if (block.type === 'equation' && block.rows?.some((_, i) => equationRowAnchor(block.id, i) === anchor)) equation = block;
    const children = block.type === 'list' ? block.items.flat() : 'blocks' in block ? block.blocks ?? [] : [];
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
  }
  return equation;
}

export const isReferenceSection = (kind: string | undefined) => kind === 'theorem' || kind === 'equation' || kind === 'figure';

export const canPeekReference = (target: ReadingTarget, kind: string | undefined) =>
  !!target.anchor || target.page === undefined && isReferenceSection(kind);

export function referencePreview(section: SectionContent, layer: ReadingLayer, anchor?: string, sectionKind?: string): ReadingBlocksContent | undefined {
  const content = section[layer];
  if (!content) return;
  // Stored references can address the whole theorem/equation/figure section.
  if (!anchor) return isReferenceSection(sectionKind) ? content : undefined;
  const block = referenceBlock(content.blocks, anchor);
  if (block) {
    if (block.type === 'theorem' || block.type === 'equation' || block.type === 'figure' || block.type === 'table') {
      return {...content, blocks: [block], unplacedFigures: []};
    }
    return;
  }
  const figure = content.unplacedFigures.find(entry => entry.id === anchor) ??
    [...content.figures.values()].flat().find(entry => entry.id === anchor);
  if (figure) return {...content, blocks: [], unplacedFigures: [figure]};
}
