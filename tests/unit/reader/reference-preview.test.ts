import {describe, expect, it} from 'vitest';
import type {ReaderBlock} from '../../../src/reader/doc';
import type {ReaderFigure} from '../../../src/data/reader';
import type {ReadingBlocksContent, SectionContent} from '../../../src/features/reader/shared/readingContent';
import {canPeekReference, referencePreview} from '../../../src/features/reader/tools/referencePreview';

const equation: ReaderBlock = {
  type: 'equation', id: 'equation', tex: '\\begin{aligned} a &= b \\\\ b &= c \\end{aligned}',
  rows: [{number: '4.11'}, {number: '4.12'}],
};
const theorem: ReaderBlock = {
  type: 'theorem', id: 'theorem', kind: 'theorem', number: '3.2', blocks: [equation],
};
const archiveFigure: ReaderBlock = {
  type: 'figure', id: 'figure', number: '5', image: 'loop.svg', caption: [{type: 'text', text: 'A closed path'}],
};
const heading: ReaderBlock = {type: 'heading', id: 'heading', level: 2, content: [{type: 'text', text: 'Integrals'}]};
const plot: ReaderFigure = {
  id: 'plot', source_id: 'book', section_id: 'integrals', version: 1, spec: {}, author: 'owner',
  anchor: {exact: 'theorem', prefix: '', suffix: ''}, caption: 'Interactive plot',
};
const original: ReadingBlocksContent = {
  blocks: [heading, theorem, archiveFigure], macros: {'\\C': '\\mathbb{C}'},
  assets: {'loop.svg': {mediaType: 'image/svg+xml', bytes: new Uint8Array()}},
  figures: new Map([['theorem', [plot]]]), unplacedFigures: [],
};
const section: SectionContent = {
  original, references: {sections: new Map(), names: new Map()},
  explained: {
    ...original, blocks: [{...heading, id: equation.id}], figures: new Map(),
    claude: true, writtenAt: null, stale: false, citations: [],
  },
};

describe('reader reference previews', () => {
  it('keeps page citations as direct page links even when their section is a theorem', () => {
    expect(canPeekReference({sectionId: 'theorem', page: 3}, 'theorem')).toBe(false);
    expect(canPeekReference({sectionId: 'theorem'}, 'theorem')).toBe(true);
    expect(canPeekReference({sectionId: 'theorem', anchor: 'equation', page: 3}, 'theorem')).toBe(true);
  });
  it('finds a nested numbered equation row and retains the source macros', () => {
    const preview = referencePreview(section, 'original', 'equation-row-1');
    expect(preview?.blocks).toEqual([equation]);
    expect(preview?.macros).toBe(original.macros);
    expect(referencePreview(section, 'original', 'equation-row-2')).toBeUndefined();
  });

  it('keeps the theorem statement, archived figure and an attached plot available to the rendering view', () => {
    const statement = referencePreview(section, 'original', 'theorem');
    expect(statement?.blocks).toEqual([theorem]);
    expect(statement?.figures.get(theorem.id)).toEqual([plot]);
    const figure = referencePreview(section, 'original', 'figure');
    expect(figure?.blocks).toEqual([archiveFigure]);
    expect(figure?.assets).toBe(original.assets);
    expect(referencePreview(section, 'original', 'plot')?.unplacedFigures).toEqual([plot]);
  });

  it('leaves heading links on the requested layer instead of peeking at a reused block id', () => {
    expect(referencePreview(section, 'original', 'equation')?.blocks).toEqual([equation]);
    expect(referencePreview(section, 'explained', 'equation')).toBeUndefined();
    expect(referencePreview(section, 'crash', 'equation')).toBeUndefined();
    expect(referencePreview(section, 'original', 'heading')).toBeUndefined();
  });

  it('peeks at a whole stored theorem, equation or figure section without a separate block anchor', () => {
    for (const kind of ['theorem', 'equation', 'figure']) {
      expect(referencePreview(section, 'original', undefined, kind)).toBe(original);
    }
    expect(referencePreview(section, 'explained', undefined, 'theorem')).toBe(section.explained);
    expect(referencePreview(section, 'original', undefined, 'chapter')).toBeUndefined();
  });
});
