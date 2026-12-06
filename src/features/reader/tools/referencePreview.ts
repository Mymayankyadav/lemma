import type {ReaderBlock} from '../../../reader/doc';
import {plainText} from '../../../reader/doc/document';
import {equationRowAnchor, type ReadingBlocksContent, type SectionContent} from '../shared/readingContent';
import type {ReadingLayer, ReadingTarget} from '../shared/readingModel';

export type OpenReaderPeek = (target: ReadingTarget, layer: ReadingLayer, trigger: HTMLAnchorElement) => boolean;

function referenceBlock(blocks: ReaderBlock[], anchor: string) {
  const pending = blocks.map((block, index) => ({block, siblings: blocks, index})).reverse();
  let equation: typeof pending[number] | undefined;
  while (pending.length) {
    const entry = pending.pop()!, {block} = entry;
    if (block.id === anchor) return entry;
    if (block.type === 'equation' && block.rows?.some((_, i) => equationRowAnchor(block.id, i) === anchor)) equation = entry;
    const groups = block.type === 'list' ? block.items : 'blocks' in block ? [block.blocks ?? []] : [];
    for (let group = groups.length - 1; group >= 0; group--) {
      const siblings = groups[group];
      for (let index = siblings.length - 1; index >= 0; index--) pending.push({block: siblings[index], siblings, index});
    }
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
  const target = referenceBlock(content.blocks, anchor);
  if (target) {
    const {block, siblings, index} = target;
    if (block.type === 'theorem' || block.type === 'equation' || block.type === 'figure' || block.type === 'table') {
      return {...content, blocks: [block], unplacedFigures: []};
    }
    if (block.type === 'heading') {
      const next = siblings.findIndex((entry, at) => at > index && entry.type === 'heading' && entry.level <= block.level);
      const blocks = siblings.slice(index, next < 0 ? undefined : next);
      const title = plainText(block.content).trim();
      const numbered = /^(?:theorem|definition|lemma|proposition|corollary|example|exercise|remark|equation|eq\.?|figure|fig\.?)\s+(?:\(\s*\d+(?:\.\d+)*[a-z]?\s*\)|\d+(?:\.\d+)*[a-z]?)(?=$|[\s:.,–—-])/iu.test(title);
      const equation = /^\(\s*\d+(?:\.\d+)*[a-z]?\s*\)(?=$|[\s:.,–—-])/iu.test(title) &&
        blocks.some(entry => entry.type === 'equation');
      if (numbered || equation) return {...content, blocks, unplacedFigures: []};
    }
    return;
  }
  const figure = content.unplacedFigures.find(entry => entry.id === anchor) ??
    [...content.figures.values()].flat().find(entry => entry.id === anchor);
  if (figure) return {...content, blocks: [], unplacedFigures: [figure]};
}
