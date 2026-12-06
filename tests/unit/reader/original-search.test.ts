import {expect, it} from 'vitest';
import type {ReaderBlock} from '../../../src/reader/doc';
import type {ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {originalSearchHits} from '../../../src/features/reader/tools/originalSearch';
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
