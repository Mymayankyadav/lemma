import {expect, it} from 'vitest';
import type {ReaderBlock, ReaderDocument} from '../../../src/reader/doc';
import {sectionPath, type ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {originalDocumentSearchHits, originalSearchHits} from '../../../src/features/reader/tools/originalSearch';
import {indexedSectionBlocks, indexOriginal} from '../../../src/features/reader/shared/documentModel';
import {rankedSearchHits} from '../../../src/features/reader/tools/search';

const book: ReaderBook = {id: 'book', title: 'Analysis', returnTo: '/projects', pdf: false,
  structureVersion: 1, pageCount: null, position: null, progress: [], sections: [
    {id: 'section', title: 'Cauchy', kind: 'section', parentId: null, ord: 1, minutes: {}},
  ]};
const blocks: ReaderBlock[] = [
  {type: 'paragraph', id: 'passage', content: [{type: 'text', text: 'Its integral around a closed curve in the disk vanishes.'}]},
  {type: 'theorem', id: 'theorem', kind: 'theorem', number: '3.2', blocks: [
    {type: 'equation', id: 'equation', tex: String.raw`\frac {x^{2}} {y}`},
  ]},
  {type: 'figure', id: 'figure', caption: [{type: 'text', text: 'A contour in the punctured plane'}]},
];
const originals = new Map([['section', {blocks}]]);

it('searches extracted native source and separately stored theorem rows with the mounted block IDs', () => {
  const document: ReaderDocument = {format: 'latex', macros: {}, assets: {}, warnings: [],
    references: {'thm:attached': {sectionId: 'native-source', blockId: 'attached-theorem'}}, sections: [{
      id: 'native-source', kind: 'section', title: 'Native chapter', children: [], words: 10,
      minutes: {original: 1, explained: 1, crash: 1}, blocks: [{type: 'theorem', id: 'attached-theorem', kind: 'theorem', number: '1',
        blocks: [{type: 'paragraph', id: 'statement', content: [{type: 'text', text: 'The attached native statement survives its PDF carrier.'}]}]}],
    }]};
  const source = document.sections[0];
  const parent = {...book.sections[0], title: source.title, anchor: source.id};
  const child = {...parent, id: 'theorem-row', parentId: parent.id, kind: 'theorem', title: 'Theorem 1', anchor: 'thm:attached', ord: 2};
  const native = {...book, sections: [parent, child]};
  const hits = originalDocumentSearchHits(native, document, 'attached native statement');
  const hit = hits.find(hit => hit.sectionId === child.id)!;
  const mounted = indexedSectionBlocks(indexOriginal(document, native.sections), child)!;
  expect(hit.quote).toBe('attached native statement');
  expect(mounted[0].type).toBe('theorem');
  if (mounted[0].type === 'theorem') expect(mounted[0].blocks.some(block => block.id === hit.anchor)).toBe(true);
  expect(originalDocumentSearchHits(native, document, 'thm:attached').some(hit => hit.kind === 'label')).toBe(true);
});

it('finds displayed source prose without relying on a saved section body or an RPC result', () => {
  const hits = originalSearchHits(book, originals, 'closed curve in the disk');
  expect(hits.map(hit => [hit.bookId, hit.sectionId, hit.anchor, hit.layer, hit.quote]))
    .toEqual([['book', 'section', 'passage', 'original', 'closed curve in the disk']]);
  expect(originalSearchHits(book, originals, 'not in the file')).toEqual([]);
  // A precise parsed target supersedes a duplicate, unanchored SQL section hit.
  expect(rankedSearchHits([{...hits[0], anchor: undefined, rank: 64}, ...hits])).toEqual(hits);
});

it('searches nested TeX and figure captions with stable block targets', () => {
  expect(originalSearchHits(book, originals, String.raw`\frac{x^2}{y}`).map(hit => hit.anchor)).toEqual(['equation']);
  expect(originalSearchHits(book, originals, 'punctured plane').map(hit => hit.anchor)).toEqual(['figure']);
});

it('ranks a printed Markdown heading label above its earlier prose mention', () => {
  const source: ReaderBlock[] = [
    {type: 'paragraph', id: 'mention', content: [{type: 'text', text: 'We will apply Theorem 3.2 later.'}]},
    {type: 'heading', id: 'heading', level: 2, content: [{type: 'text', text: 'Theorem 3.2'}]},
  ];
  const [found] = originalSearchHits(book, new Map([['section', {blocks: source}]]), 'Theorem 3.2');
  expect(found.kind).toBe('label');
  expect(found.anchor).toBe('heading');
  expect(found.rank).toBeGreaterThan(120);
});

it('finds a remote file equation tag ahead of a prose mention and an unanchored persisted label', () => {
  const remote = {...book, id: 'remote-book'};
  const original: ReaderBlock[] = [
    {type: 'paragraph', id: 'mention', content: [{type: 'text', text: 'See (4.12) below.'}]},
    {type: 'equation', id: 'tagged', tex: 'x=y\\tag{4.12}'},
  ];
  for (const query of ['(4.12)', 'Equation ( 4.12 )']) {
    const [hit] = originalSearchHits(remote, new Map([['section', {blocks: original}]]), query);
    expect(hit.kind).toBe('label');
    expect(hit.anchor).toBe('tagged');
    expect(sectionPath(hit.bookId, hit, hit.layer)).toBe('/read/remote-book/section?layer=original&anchor=tagged');
    expect(rankedSearchHits([{...hit, id: 'stored', anchor: undefined, rank: 120}, hit])).toEqual([hit]);
  }
});

it('searches source phrases across paragraphs without repeating inline formulas or crossing sections', () => {
  const original: ReaderBlock[] = [
    {type: 'heading', id: 'heading', level: 1, content: [{type: 'text', text: 'Limits'}]},
    {type: 'paragraph', id: 'first', content: [{type: 'text', text: 'The eigenvalues become'}]},
    {type: 'paragraph', id: 'second', content: [{type: 'text', text: 'continuous across the limiting interval.'}]},
    {type: 'paragraph', id: 'math', content: [{type: 'text', text: 'A curve '}, {type: 'math', tex: '\\gamma'}]},
    {type: 'paragraph', id: 'after-math', content: [{type: 'text', text: 'has a winding number.'}]},
  ];
  const source = new Map([['section', {blocks: original}]]);
  expect(originalSearchHits(book, source, 'become continuous').map(hit => [hit.anchor, hit.quote]))
    .toEqual([['first', 'become continuous']]);
  expect(originalSearchHits(book, source, 'Limits The eigenvalues').map(hit => hit.anchor)).toEqual(['heading']);
  expect(originalSearchHits(book, source, '\\gamma has a winding number').map(hit => hit.anchor)).toEqual(['math']);
  expect(originalSearchHits(book, source, '\\gamma \\gamma')).toEqual([]);
  const second = {...book.sections[0], id: 'second-section', ord: 2};
  const split = new Map([['section', {blocks: [original[1]]}], [second.id, {blocks: [original[2]]}]]);
  expect(originalSearchHits({...book, sections: [...book.sections, second]}, split, 'become continuous')).toEqual([]);
});

it('keeps nested figure text and its caption in their rendered reading order', () => {
  const original: ReaderBlock[] = [{type: 'figure', id: 'figure',
    body: [{type: 'text', text: 'Begin with'}],
    blocks: [{type: 'paragraph', id: 'inside', content: [{type: 'text', text: 'an enclosed region.'}]}],
    caption: [{type: 'text', text: 'Finish with a contour.'}]}];
  const source = new Map([['section', {blocks: original}]]);
  expect(originalSearchHits(book, source, 'region. Finish').map(hit => hit.anchor)).toEqual(['inside']);
  expect(originalSearchHits(book, source, 'Begin with Finish')).toEqual([]);
});

it('normalizes known display and inline math without depending on the query syntax heuristic', () => {
  const cases: ReaderBlock[] = [
    {type: 'equation', id: 'display', tex: 'f ( {x} )'},
    {type: 'paragraph', id: 'inline', content: [{type: 'text', text: 'Consider '}, {type: 'math', tex: 'f ( {x} )'}]},
  ];
  for (const block of cases) {
    const [hit] = originalSearchHits(book, new Map([['section', {blocks: [block]}]]), 'f(x)');
    expect(hit.anchor).toBe(block.id);
    expect(hit.quote).toBe('f ( {x} )');
  }
  const paragraph: ReaderBlock = {type: 'paragraph', id: 'mixed', content: [
    {type: 'text', text: 'A closed curve '}, {type: 'math', tex: String.raw`\gamma`}, {type: 'text', text: ' in the disk.'},
  ]};
  const [mixed] = originalSearchHits(book, new Map([['section', {blocks: [paragraph]}]]), String.raw`closed curve \gamma`);
  expect(mixed.anchor).toBe('mixed');
  expect(mixed.quote).toBe(String.raw`closed curve \gamma`);
});

it('keeps explicit TeX matches within a formula while allowing prose between inline formulas', () => {
  const separate: ReaderBlock[] = [{type: 'equation', id: 'alpha', tex: '\\alpha'}, {type: 'equation', id: 'beta', tex: '\\beta'}];
  const scan = (blocks: ReaderBlock[], query = '\\alpha\\beta') => originalSearchHits(book, new Map([['section', {blocks}]]), query);
  expect(scan(separate)).toEqual([]);
  expect(scan([{type: 'code', id: 'code', text: '$$\\alpha$$\n\n$$\\beta$$'}])).toEqual([]);
  expect(scan(separate, '\\alpha')[0].anchor).toBe('alpha');
  expect(scan(separate, '\\beta')[0].anchor).toBe('beta');
  expect(scan([{type: 'equation', id: 'combined', tex: '\\alpha {\\beta}'}])[0].anchor).toBe('combined');
  const inline: ReaderBlock = {type: 'paragraph', id: 'inline', content: [
    {type: 'math', tex: '\\alpha'}, {type: 'text', text: ' '}, {type: 'math', tex: '\\beta'},
  ]};
  expect(scan([inline])).toEqual([]);
  expect(scan([{type: 'paragraph', id: 'a', content: [{type: 'math', tex: '\\alpha'}]},
    {type: 'paragraph', id: 'b', content: [{type: 'math', tex: '\\beta'}]}])).toEqual([]);
  expect(scan([{type: 'table', id: 'table', rows: [[[{type: 'math', tex: '\\alpha'}], [{type: 'math', tex: '\\beta'}]]]}])).toEqual([]);
  expect(scan([{...inline, content: [{type: 'math', tex: '\\alpha'}, {type: 'text', text: ' and '},
    {type: 'math', tex: '\\beta'}]}], '\\alpha and \\beta')[0].anchor).toBe('inline');
});
