import {describe, expect, it} from 'vitest';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import {sectionPath, type ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {
  groupSearchHits, isReaderLabelQuery, isSearchTex, labelTarget, localSearchLabels, normalizeSearchTex, rankedSearchHits,
  numberedHeadingAnchor, searchSpans, taggedEquationAnchor, type ReaderSearchHit,
} from '../../../src/features/reader/tools/search';

const book: ReaderBook = {
  id: 'analysis', title: 'Analysis', returnTo: '/projects', pdf: false, structureVersion: 1, pageCount: null,
  sections: [
    {id: 'integrals', title: 'Integrals', kind: 'section', parentId: null, ord: 0, minutes: {}},
    {id: 'series', title: 'Series', kind: 'section', parentId: null, ord: 1, minutes: {}},
  ],
  position: null, progress: [],
};

const content: SectionContent = {
  original: {blocks: [], macros: {}, assets: {}, figures: new Map(), unplacedFigures: []},
  references: {
    sections: new Map(),
    names: new Map([
      ['Theorem 3.2', {sectionId: 'integrals', anchor: 'block-5'}],
      ['(4.12)', {sectionId: 'series', anchor: 'block-8-row-2'}],
      ['eq:sum', {sectionId: 'series', anchor: 'block-8-row-2'}],
    ]),
  },
};

function hit(overrides: Partial<ReaderSearchHit> = {}): ReaderSearchHit {
  return {
    id: 'original', bookId: 'analysis', bookTitle: 'Analysis', sectionId: 'integrals', sectionTitle: 'Integrals',
    layer: 'original', kind: 'section', rank: 60, snippet: 'The integral is finite.', ...overrides,
  };
}

describe('reader search', () => {
  it('jumps to a theorem in a different section and a numbered row in an equation', () => {
    const [theorem] = localSearchLabels(book, 'series', content, ' theorem   3.2 ');
    expect(sectionPath(theorem.bookId, theorem, theorem.layer)).toBe('/read/analysis/integrals?layer=original&anchor=block-5');

    const [equation] = localSearchLabels(book, 'integrals', content, 'Equation ( 4.12 )');
    expect(sectionPath(equation.bookId, equation, equation.layer)).toBe('/read/analysis/series?layer=original&anchor=block-8-row-2');
    expect(labelTarget(content.references.names, '#eq:sum')).toEqual({sectionId: 'series', anchor: 'block-8-row-2'});
    expect(localSearchLabels(book, 'integrals', content, '(4.13)')).toEqual([]);
    expect(['Theorem 3.2', '(4.12)', 'Equation 4.12', 'eq:sum', 'integrals'].map(isReaderLabelQuery))
      .toEqual([true, true, true, true, false]);
  });

  it('normalizes spaces and braces in TeX and highlights only the actual source span', () => {
    const query = String.raw`\(\frac{ {x ^{2}} }{ y }\)`;
    const source = '📚 Before ' + String.raw`$\frac {x^2}{y}$` + ' after.';
    expect(normalizeSearchTex(query)).toBe(String.raw`\fracx^2y`);
    expect(searchSpans(source, query).map(({start, end}) => source.slice(start, end)))
      .toEqual([String.raw`\frac {x^2}{y`]);
    expect(searchSpans(source, String.raw`\frac{{X}^2}{y}`)).toEqual([]);
    expect(searchSpans(source, '$ { } $')).toEqual([]);
  });

  it('resolves Markdown equation tags in their own layer without an original reference', () => {
    const explained = {...content.original, claude: true, writtenAt: null, stale: false, citations: [], blocks: [
      {type: 'paragraph' as const, id: 'mention', content: [{type: 'text' as const, text: 'See (4.12) below.'}]},
      {type: 'equation' as const, id: 'tagged', tex: 'x=2\\tag{4.12}'},
      {type: 'equation' as const, id: 'starred', tex: 'y=3\\tag*{4.13}'},
    ]};
    const current = {...content, explained};
    const hits = localSearchLabels(book, 'integrals', current, 'Equation ( 4.12 )');
    const layer = hits.find(result => result.layer === 'explained')!;
    expect(sectionPath(layer.bookId, layer, layer.layer)).toBe('/read/analysis/integrals?layer=explained&anchor=tagged');
    expect(taggedEquationAnchor(explained.blocks, '(4.13)')).toBe('starred');
    expect(taggedEquationAnchor([{type: 'equation', id: 'escaped', tex: 'x\\\\tag{4.12}'}], '(4.12)')).toBeUndefined();
    const original = {...content.original, blocks: explained.blocks};
    const unanchored = {...content, original, references: {...content.references,
      names: new Map([['(4.12)', {sectionId: 'integrals'}]])}};
    expect(localSearchLabels(book, 'integrals', unanchored, '(4.12)')[0].anchor).toBe('tagged');
  });

  it('highlights phrases across spacing and can use the matched word from a ranked excerpt', () => {
    const source = 'The finite\nintegral and the finite integral both converge.';
    expect(searchSpans(source, 'FINITE INTEGRAL').map(({start, end}) => source.slice(start, end)))
      .toEqual(['finite\nintegral', 'finite integral']);
    expect(searchSpans(source, 'converging', 'converge').map(({start, end}) => source.slice(start, end)))
      .toEqual(['converge']);
  });

  it('jumps to printed Markdown heading labels before prose and ignores fenced examples', () => {
    const blocks = [
      {type: 'paragraph' as const, id: 'mention', content: [{type: 'text' as const, text: 'We apply Theorem 3.2 later.'}]},
      {type: 'heading' as const, id: 'heading', level: 2, content: [{type: 'strong' as const, content: [{type: 'text' as const, text: 'Theorem 3.2'}]}]},
    ];
    const explained = {...content.original, claude: true, writtenAt: null, stale: false, citations: [], blocks,
      localReferences: {sections: new Map(), names: new Map([['theorem-32', {sectionId: 'integrals', anchor: 'heading'}]])}};
    const found = localSearchLabels(book, 'integrals', {...content, explained}, ' theorem   3.2 ')
      .find(hit => hit.layer === 'explained')!;
    expect(sectionPath(found.bookId, found, found.layer)).toBe('/read/analysis/integrals?layer=explained&anchor=heading');
    expect(numberedHeadingAnchor(blocks, 'Theorem 3.20')).toBeUndefined();
    expect(numberedHeadingAnchor(blocks, 'theorem')).toBeUndefined();
    expect(numberedHeadingAnchor([{type: 'code', id: 'code', text: '## Theorem 3.2'}], 'Theorem 3.2')).toBeUndefined();
    for (const [title, query] of [['Theorem 3.2 (Compactness)', 'Theorem 3.2'], ['Equation 4.12: Identity', '(4.12)'],
      ['Equation (4.12): Identity', 'Eq. 4.12'], ['( 4.12 ): Identity', 'Equation 4.12'], ['§ 3.2: Scope', '§3.2']]) {
      expect(numberedHeadingAnchor([{type: 'heading', id: 'titled', level: 2, content: [{type: 'text', text: title}]}], query)).toBe('titled');
    }
  });

  it('preserves PDF outline labels and saved Original Markdown fallbacks', () => {
    const references = {...content.references, names: new Map([['Chapter II', {sectionId: 'integrals', anchor: 'outline', page: 1}]])};
    expect(localSearchLabels({...book, pdf: true}, 'integrals', {...content, references}, 'Chapter II')[0].anchor).toBe('outline');
    const original = {...content.original, localReferences: content.references};
    expect(localSearchLabels({...book, pdf: true}, 'integrals', {...content, original}, 'Theorem 3.2')[0].anchor).toBe('block-5');
  });

  it('normalizes raw subtraction as TeX while keeping hyphenated prose case-insensitive', () => {
    for (const query of ['x - y', 'x-y', '(x - y)', '- x', '12.5 - 2']) expect(isSearchTex(query)).toBe(true);
    expect(searchSpans('The expression is x-y.', 'x - y').map(({start, end}) => 'The expression is x-y.'.slice(start, end)))
      .toEqual(['x-y']);
    expect(isSearchTex('WELL-DEFINED')).toBe(false);
    expect(searchSpans('It is well-defined.', 'WELL-DEFINED')).toEqual([{start: 6, end: 18}]);
  });

  it('keeps raw dollar formula boundaries and finds a later valid match within the requested limit', () => {
    const query = '\\alpha\\beta';
    for (const source of ['$$\\alpha$$\n\n$$\\beta$$', '$\\alpha$$\\beta$', '$\\alpha$ $\\beta$', '$\\alpha$ {} $\\beta$']) {
      expect(searchSpans(source, query)).toEqual([]);
      const later = source + '\n\n$$\\alpha {\\beta}$$';
      expect(searchSpans(later, query, undefined, true, 1).map(({start, end}) => later.slice(start, end))).toEqual(['\\alpha {\\beta']);
    }
    const mixed = 'A closed curve $\\gamma$ remains.';
    expect(searchSpans(mixed, 'closed curve \\gamma').map(({start, end}) => mixed.slice(start, end))).toEqual(['closed curve $\\gamma']);
  });

  it('ranks a precise anchor ahead of text, deduplicates the label and groups by book and section', () => {
    const exact = hit({kind: 'label', id: 'found-label', rank: 119, anchor: 'block-5'});
    const stored = hit({kind: 'label', id: 'saved', rank: 100});
    const original = hit();
    const explained = hit({kind: 'layer', id: 'explained', layer: 'explained', rank: 62});
    const secondBook = hit({bookId: 'algebra', bookTitle: 'Algebra', rank: 40});
    const otherSection = hit({sectionId: 'series', sectionTitle: 'Series', id: 'second', rank: 30});
    const hits = [otherSection, original, stored, secondBook, explained, exact, original];
    expect(rankedSearchHits(hits)).toEqual([exact, explained, original, secondBook, otherSection]);
    expect(groupSearchHits(hits).map(group => [group.bookTitle, group.sectionTitle, group.hits.map(item => item.id)]))
      .toEqual([
        ['Analysis', 'Integrals', ['found-label', 'explained', 'original']],
        ['Algebra', 'Integrals', ['original']],
        ['Analysis', 'Series', ['second']],
      ]);
  });
});
