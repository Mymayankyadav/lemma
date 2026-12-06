import {expect, it} from 'vitest';
import type {ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {findReaderSearchMatch} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import {originalSearchHits} from '../../../src/features/reader/tools/originalSearch';

it('searches and highlights a source-only EPUB MathML equation', () => {
  const mathml = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi><mo>=</mo><mn>2</mn></math>';
  const book: ReaderBook = {id: 'epub', title: 'EPUB', returnTo: '/projects', pdf: false, structureVersion: 1,
    pageCount: null, position: null, progress: [], sections: [
      {id: 'section', title: 'Equations', kind: 'section', parentId: null, ord: 1, minutes: {}},
    ]};
  // EPUB display blocks have MathML without a TeX or text fallback.
  const originals = new Map([['section', {blocks: [{type: 'equation' as const, id: 'equation', mathml}]}]]);
  const root = document.createElement('main');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Equations</h1>' +
    '<div data-reader-anchor="equation"><span class="reader-mathml">' + mathml + '</span></div></article>';
  for (const query of ['x = 2', 'x']) {
    const [hit] = originalSearchHits(book, originals, query);
    expect(hit.anchor).toBe('equation');
    const found = findReaderSearchMatch(root, {hit, query})!;
    expect(found.element).toBe(root.querySelector('.reader-mathml'));
    expect(found.element.textContent).toBe('x=2');
  }
});
