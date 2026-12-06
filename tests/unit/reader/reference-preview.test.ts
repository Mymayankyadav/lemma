import {describe, expect, it} from 'vitest';
import type {ReaderBlock} from '../../../src/reader/doc';
import type {ReaderFigure} from '../../../src/data/reader';
import type {ReadingBlocksContent, SectionContent} from '../../../src/features/reader/shared/readingContent';
import {canPeekReference, referencePreview} from '../../../src/features/reader/tools/referencePreview';
import {DocumentBuilder, plainText} from '../../../src/reader/doc/document';
import {buildMarkdown} from '../../../src/reader/doc/markdown';
import {documentBlocks, localDocumentReferences} from '../../../src/features/reader/shared/documentModel';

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

  it('peeks at parsed numbered Markdown headings through their bounded statements', () => {
    const builder = new DocumentBuilder('markdown');
    buildMarkdown('See [Theorem 9.7](#theorem-97), [the equation](#equation-412), [the figure](#figure-23), and [notes](#review-notes).\n\n' +
      '## **Theorem 9.7**\n\nEvery compact metric space is complete.\n\n### Proof detail\n\nTake a Cauchy sequence.\n\n' +
      '## Equation (4.12)\n\n$$x^2 + y^2 = 1$$\n\n## Figure 2.3\n\n![The boundary curve](loop.svg "The boundary curve")\n\n' +
      '# Review notes\n\nThis is outside every declaration.', builder);
    const blocks = documentBlocks(builder.document);
    const references = localDocumentReferences(builder.document, 'section');
    const explained = {...section.explained!, blocks, localReferences: references};
    const parsed = {...section, explained};
    const get = (name: string) => referencePreview(parsed, 'explained', references.names.get(name)?.anchor);
    const theoremPreview = get('theorem-97');
    expect(theoremPreview?.blocks.map(block => block.type)).toEqual(['heading', 'paragraph', 'heading', 'paragraph']);
    expect(theoremPreview?.blocks.map(block => 'content' in block ? plainText(block.content) : '').join(' '))
      .toBe('Theorem 9.7 Every compact metric space is complete. Proof detail Take a Cauchy sequence.');
    expect(get('equation-412')?.blocks.map(block => block.type)).toEqual(['heading', 'equation']);
    expect(get('figure-23')?.blocks.map(block => block.type)).toEqual(['heading', 'figure']);
    const figure = get('figure-23')?.blocks.find(block => block.type === 'figure');
    expect(figure?.type === 'figure' && plainText(figure.caption)).toBe('The boundary curve');
    expect(theoremPreview?.macros).toBe(explained.macros);
    expect(theoremPreview?.assets).toBe(explained.assets);
    expect(theoremPreview?.localReferences).toBe(references);
    expect(get('review-notes')).toBeUndefined();
    expect(referencePreview(parsed, 'crash', references.names.get('theorem-97')?.anchor)).toBeUndefined();
  });
});
