import {expect, it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {findReaderSearchMatch, ReaderSearchPassage} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import type {ReaderSearchHit} from '../../../src/features/reader/tools/search';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';

const hit: ReaderSearchHit = {id: 'hit', bookId: 'book', bookTitle: 'Book', sectionId: 'section',
  sectionTitle: 'Continuity', layer: 'explained', kind: 'layer', snippet: 'Continuity of the curve.', rank: 60};

it('highlights the chosen layer passage when the section heading contains the same word', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Continuity</h1>' +
    '<div data-reader-mark-layer="explained"><div data-reader-anchor="paragraph"><p>Continuity of the curve.</p></div></div></article>';
  const match = findReaderSearchMatch(root, {hit, query: 'continuity'});
  expect(match?.element).toBe(root.querySelector('[data-reader-anchor="paragraph"]'));
  expect(match?.ranges[0].toString()).toBe('Continuity');
});

it('highlights an anchored source heading even when it is outside the block wrapper', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1 data-reader-anchor="heading">Reading the example</h1>' +
    '<div data-reader-mark-layer="original"><div data-reader-anchor="paragraph">Begin here.</div></div></article>';
  const focus = {hit: {...hit, kind: 'section' as const, layer: 'original' as const, anchor: 'heading'}, query: 'Reading the example'};
  const found = findReaderSearchMatch(root, focus)!;
  expect(found.element).toBe(root.querySelector('h1'));
  expect(found.ranges[0].toString()).toBe('Reading the example');
});

it('does not paint an explicit TeX match synthesized from separate display or inline formulas', () => {
  const formula = (tex: string) => '<span class="lemma-math"><annotation encoding="application/x-tex">' + tex + '</annotation></span>';
  for (const blocks of [
    '<div data-reader-anchor="a"><div class="reader-equation">' + formula('\\alpha') + '</div></div>' +
      '<div data-reader-anchor="b"><div class="reader-equation">' + formula('\\beta') + '</div></div>',
    '<div data-reader-anchor="p"><p>' + formula('\\alpha') + ' ' + formula('\\beta') + '</p></div>',
  ]) {
    const root = document.createElement('div');
    root.innerHTML = '<article class="reader-section"><div data-reader-mark-layer="explained">' + blocks + '</div></article>';
    expect(findReaderSearchMatch(root, {hit, query: '\\alpha\\beta'})).toBeUndefined();
    root.querySelector('[data-reader-mark-layer]')!.innerHTML = '<div data-reader-anchor="combined"><div class="reader-equation">' + formula('\\alpha {\\beta}') + '</div></div>';
    expect(findReaderSearchMatch(root, {hit, query: '\\alpha\\beta'})?.element).toBe(root.querySelector('.lemma-math'));
  }
});

it('visits each matching formula in the same paragraph', () => {
  const root = document.createElement('div');
  const formula = '<span class="lemma-math"><annotation encoding="application/x-tex">x^2</annotation></span>';
  root.innerHTML = '<article class="reader-section"><div data-reader-mark-layer="explained">' +
    '<div data-reader-anchor="p"><p>First ' + formula + ', then ' + formula + ' again.</p></div></div></article>';
  const formulas = root.querySelectorAll('.lemma-math');
  for (const occurrence of [0, 1]) {
    const focus = {hit: {...hit, anchor: 'p', occurrence}, query: 'x^2'};
    expect(findReaderSearchMatch(root, focus)?.element).toBe(formulas[occurrence]);
  }
});

it('resolves a plain layer result to its printed heading without using another layer’s reused id', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1 data-reader-anchor="heading">Original title</h1>' +
    '<div data-reader-mark-layer="explained"><div data-reader-anchor="mention">We will apply Theorem 3.2 later.</div>' +
    '<div data-reader-anchor="heading"><h2>Theorem 3.2</h2></div></div></article>';
  const original: SectionContent['original'] = {blocks: [], assets: {}, macros: {}, figures: new Map(), unplacedFigures: []};
  const content: SectionContent = {original, references: {names: new Map(), sections: new Map()}, explained: {
    ...original, claude: true, writtenAt: null, stale: false, citations: [], blocks: [
      {type: 'paragraph', id: 'mention', content: [{type: 'text', text: 'We will apply Theorem 3.2 later.'}]},
      {type: 'heading', id: 'heading', level: 2, content: [{type: 'text', text: 'Theorem 3.2'}]},
    ],
  }};
  const found = findReaderSearchMatch(root, {hit: {...hit, quote: 'Theorem 3.2'}, query: 'Theorem 3.2'}, content);
  expect(found?.element).toBe(root.querySelector('[data-reader-mark-layer="explained"] [data-reader-anchor="heading"]'));
  expect(found?.ranges).toEqual([]);
});

it('keeps a PDF result on its physical page when the selectable PDF layer is unavailable', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Continuity</h1><div data-reader-mark-layer="original">' +
    '<div data-reader-anchor="p2" data-reader-mark-page="2"><p>Continuity on the earlier page.</p></div>' +
    '<div data-reader-anchor="p3" data-reader-mark-page="3"><p>Continuity on the requested page.</p></div>' +
    '</div></article>';
  const focus = {hit: {...hit, kind: 'page' as const, layer: 'original' as const, page: 3}, query: 'continuity'};
  expect(findReaderSearchMatch(root, focus, undefined, true)?.element).toBe(root.querySelector('[data-reader-anchor="p3"]'));
  root.querySelector('[data-reader-anchor="p3"]')!.remove();
  expect(findReaderSearchMatch(root, focus, undefined, true)).toBeUndefined();
});

it('highlights native PDF words split across font runs while preserving line boundaries', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Continuity</h1></article>' +
    '<div class="reader-pdf-page"><div class="textLayer" aria-label="Selectable text for PDF page 2">' +
    '<span>A com</span><span>pact set.</span><br><span>in</span><br><span>to the proof.</span></div></div>';
  const focus = {hit: {...hit, kind: 'page' as const, layer: 'original' as const, page: 2}, query: 'compact set'};
  const found = findReaderSearchMatch(root, focus, undefined, true)!;
  expect(found.element).toBe(root.querySelector('.textLayer'));
  expect(found.ranges[0].toString()).toBe('compact set');
  expect(findReaderSearchMatch(root, {...focus, query: 'into'}, undefined, true)).toBeUndefined();
  const spaced = findReaderSearchMatch(root, {...focus, query: 'in to the proof'}, undefined, true)!;
  expect(spaced.ranges[0].startContainer).toBe(root.querySelectorAll('span')[2].firstChild);
  expect(spaced.ranges[0].endContainer).toBe(root.querySelectorAll('span')[3].firstChild);
});

it('highlights virtual text-source page hits without requiring physical PDF metadata', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Operators</h1>' +
    '<div class="reader-mark-blocks"><div data-reader-anchor="prose"><p>An operator on a compact metric space.</p></div>' +
    '<div data-reader-anchor="formula"><span class="lemma-math"><annotation encoding="application/x-tex">f ( {x} )</annotation></span></div></div></article>';
  const focus = {hit: {...hit, kind: 'page' as const, layer: 'original' as const, page: 1}, query: 'compact metric space'};
  const found = findReaderSearchMatch(root, focus, undefined, false)!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="prose"]'));
  expect(found.ranges[0].toString()).toBe('compact metric space');
  expect(findReaderSearchMatch(root, {...focus, query: 'f(x)'}, undefined, false)?.element).toBe(root.querySelector('.lemma-math'));
  expect(findReaderSearchMatch(root, focus, undefined, true)).toBeUndefined();
});

it('highlights the anchored virtual-page match across paragraphs before a later duplicate', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Functions</h1>' +
    '<div class="reader-mark-blocks"><div data-reader-anchor="block-3"><p>A function becomes</p></div>' +
    '<div data-reader-anchor="block-4"><p>continuous for bounded values.</p></div>' +
    '<div data-reader-anchor="block-6"><p>This example also becomes continuous for bounded values.</p></div></div></article>';
  const focus = {hit: {...hit, kind: 'page' as const, layer: 'original' as const, page: 3, anchor: 'block-3',
    quote: 'becomes\n\ncontinuous'}, query: 'becomes continuous'};
  const found = findReaderSearchMatch(root, focus)!;
  const start = root.querySelector('[data-reader-anchor="block-3"]')!;
  const end = root.querySelector('[data-reader-anchor="block-4"] p')!;
  expect(found.element).toBe(start);
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(start.querySelector('p')!.firstChild);
  expect(found.ranges[0].startOffset).toBe('A function '.length);
  expect(found.ranges[0].endContainer).toBe(end.firstChild);
  expect(found.ranges[0].endOffset).toBe('continuous'.length);

  start.insertAdjacentHTML('beforebegin',
    '<div data-reader-anchor="block-2" data-reader-mark-page="2"><p>An earlier example becomes continuous too.</p></div>');
  const repeated = findReaderSearchMatch(root, focus)!;
  expect(repeated.element).toBe(start);
  expect(repeated.ranges[0].startContainer).toBe(found.ranges[0].startContainer);

  start.setAttribute('data-reader-mark-page', '3');
  end.parentElement!.setAttribute('data-reader-mark-page', '4');
  root.querySelector('[data-reader-anchor="block-6"]')!.setAttribute('data-reader-mark-page', '5');
  expect(findReaderSearchMatch(root, focus, undefined, true)).toBeUndefined();
});

it('reveals a native PDF label declaration instead of the section heading or a same-page prose mention', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Compactness</h1></article>' +
    '<div class="reader-pdf-page"><div class="textLayer" aria-label="Selectable text for PDF page 2">' +
    '<span>See Theorem 3.2 for the argument.</span><br><span>Theorem 3.2</span><br>' +
    '<span>Every compact space has the stated property.</span></div></div>';
  const focus = {hit: {...hit, kind: 'label' as const, layer: 'original' as const, page: 2, quote: 'Theorem 3.2'}, query: 'Theorem 3.2'};
  const found = findReaderSearchMatch(root, focus, undefined, true)!;
  expect(found.element).toBe(root.querySelector('.textLayer'));
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(root.querySelectorAll('span')[1].firstChild);
  expect(found.ranges[0].toString()).toBe('Theorem 3.2');
});

it('keeps an OCR label on its verified declaration instead of a native or transcribed prose mention', () => {
  for (const [query, declaration] of [
    ['Theorem 3.2', 'Theorem 3.2 (Compactness).'],
    ['Figure 2.3', 'Figure 2.3. The boundary curve.'],
    ['(4.12)', 'x^2 + y^2 = 1 (4.12)'],
  ]) {
    const root = document.createElement('div');
    root.innerHTML = '<article class="reader-section"><h1>Compactness</h1><div data-reader-mark-layer="original">' +
      '<div data-reader-anchor="mention" data-reader-mark-page="2"><p>See ' + query + ' for details.</p></div>' +
      '<div data-reader-anchor="declaration" data-reader-mark-page="2"><p>' + declaration + '</p></div></div></article>' +
      '<div class="reader-pdf-page"><div class="textLayer" aria-label="Selectable text for PDF page 2"><span>See ' + query + ' for details.</span></div></div>';
    const focus = {hit: {...hit, kind: 'label' as const, layer: 'original' as const, page: 2, quote: declaration}, query};
    const found = findReaderSearchMatch(root, focus, undefined, true)!;
    expect(found.element).toBe(root.querySelector('[data-reader-anchor="declaration"]'));
    expect(found.ranges[0].toString()).toBe(declaration);
    root.querySelector('[data-reader-anchor="declaration"]')!.remove();
    expect(findReaderSearchMatch(root, focus, undefined, true)).toBeUndefined();
    root.insertAdjacentHTML('beforeend', '<aside data-reader-search-excerpt>' + declaration + '</aside>');
    const fallback = findReaderSearchMatch(root, focus, undefined, true)!;
    expect(fallback.element).toBe(root.querySelector('[data-reader-search-excerpt]'));
    expect(fallback.inline).toBe(true);
  }
});

it('keeps an anchored prose hit ahead of a later formula containing the same term', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Angles</h1>' +
    '<div data-reader-anchor="prose"><p>Follow the angle around the curve.</p></div>' +
    '<div data-reader-anchor="equation"><span class="lemma-math"><annotation encoding="application/x-tex">\\angle{z}</annotation></span></div></article>';
  const found = findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original', anchor: 'prose'}, query: 'angle'})!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="prose"]'));
  expect(found.ranges[0].toString()).toBe('angle');
});

it('highlights a search phrase spanning adjacent table cells', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Terms</h1>' +
    '<div data-reader-anchor="table"><table><tbody><tr><td>alpha</td><td>beta</td></tr></tbody></table></div></article>';
  const found = findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original', anchor: 'table'}, query: 'alpha beta'})!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="table"]'));
  expect(found.ranges[0].startContainer).toBe(root.querySelector('td')!.firstChild);
  expect(found.ranges[0].endContainer).toBe(root.querySelectorAll('td')[1].firstChild);
  expect(found.ranges[0].endOffset).toBe(4);
});

it('highlights a visible phrase spanning paragraphs before using a source excerpt', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Eigenvalues</h1><div data-reader-mark-layer="explained">' +
    '<div data-reader-anchor="first"><p>The eigenvalues become</p></div>' +
    '<div data-reader-anchor="second"><p>continuous across the limiting interval.</p></div></div></article>';
  const found = findReaderSearchMatch(root, {hit: {...hit, quote: 'become\n\ncontinuous'}, query: 'become continuous'})!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="first"]'));
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(root.querySelector('p')!.firstChild);
  expect(found.ranges[0].startOffset).toBe('The eigenvalues '.length);
  expect(found.ranges[0].endContainer).toBe(root.querySelectorAll('p')[1].firstChild);
  expect(found.ranges[0].endOffset).toBe('continuous'.length);

  root.querySelector('article')!.dataset.readerMarkLayer = 'original';
  const blocks = root.querySelector('[data-reader-mark-layer="explained"]')!;
  blocks.removeAttribute('data-reader-mark-layer'); blocks.className = 'reader-mark-blocks';
  const original = findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original'}, query: 'become continuous'})!;
  expect(original.ranges[0].startContainer).toBe(found.ranges[0].startContainer);
  const fromHeading = findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original'}, query: 'Eigenvalues The eigenvalues'})!;
  expect(fromHeading.ranges[0].startContainer).toBe(root.querySelector('h1')!.firstChild);
  expect(fromHeading.ranges[0].endContainer).toBe(root.querySelector('p')!.firstChild);
  root.querySelector('[data-reader-anchor="second"]')!.remove();
  root.querySelector('article')!.insertAdjacentHTML('beforeend',
    '<aside data-reader-search-excerpt class="reader-search-answer">become continuous</aside>');
  expect(findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original'}, query: 'become continuous'})?.inline).toBe(true);
});

it('uses full-text context and word boundaries instead of highlighting a different earlier word', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Bounds</h1><div data-reader-mark-layer="explained">' +
    '<div data-reader-anchor="earlier"><p>A boundless region appears at first.</p></div>' +
    '<div data-reader-anchor="match"><p>The bound holds and continuity follows.</p></div></div></article>';
  const found = findReaderSearchMatch(root, {hit: {...hit, quote: 'bound holds and continuity'}, query: 'bound continuity'})!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="match"]'));
  expect(found.ranges[0].toString()).toBe('bound holds and continuity');
  const stemmed = findReaderSearchMatch(root, {hit: {...hit, quote: 'bound'}, query: 'bounding'})!;
  expect(stemmed.element).toBe(found.element);
  expect(stemmed.ranges[0].toString()).toBe('bound');
});

it('makes a match hidden in raw Markdown available in a highlighted source excerpt', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Links</h1><div data-reader-mark-layer="explained">' +
    '<div data-reader-anchor="link"><p>Read <a href="https://example.invalid/hilbert-space">the theorem</a>.</p></div></div></article>';
  const focus = {hit: {...hit, snippet: 'Read [the theorem](https://example.invalid/hilbert-space).', quote: 'hilbert-space'}, query: 'hilbert-space'};
  expect(findReaderSearchMatch(root, focus)).toBeUndefined();
  root.insertAdjacentHTML('beforeend', renderToStaticMarkup(<ReaderSearchPassage focus={focus} fallback/>));
  const found = findReaderSearchMatch(root, focus)!;
  expect(found.element).toBe(root.querySelector('[data-reader-search-excerpt]'));
  expect(found.inline).toBe(true);
  expect(found.element.querySelector('mark')?.textContent).toBe('hilbert-space');
});

it('highlights a source phrase spanning prose and inline TeX', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Winding</h1>' +
    '<div data-reader-anchor="mixed"><p>A closed curve <span class="lemma-math"><annotation encoding="application/x-tex">\\gamma</annotation></span> in the disk.</p></div></article>';
  const found = findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original', anchor: 'mixed'}, query: String.raw`closed curve \gamma`})!;
  const paragraph = root.querySelector('p')!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="mixed"]'));
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(paragraph.firstChild);
  expect(found.ranges[0].startOffset).toBe(2);
  expect(found.ranges[0].endContainer).toBe(paragraph);
  expect(found.ranges[0].endOffset).toBe(2);
});

it('normalizes a known formula when the typed query contains no TeX command or operator', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><h1>Functions</h1>' +
    '<div data-reader-anchor="equation"><span class="lemma-math"><annotation encoding="application/x-tex">f ( {x} )</annotation></span></div></article>';
  const found = findReaderSearchMatch(root, {hit: {...hit, kind: 'section', layer: 'original', anchor: 'equation'}, query: 'f(x)'})!;
  expect(found.element).toBe(root.querySelector('.lemma-math'));
});

it('jumps to a numbered layer equation ahead of an earlier prose mention and original label', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Chapter</h1><div data-reader-mark-layer="explained">' +
    '<div data-reader-anchor="mention"><p>See (4.12) below.</p></div>' +
    '<div data-reader-anchor="tagged"><span class="lemma-math"><annotation encoding="application/x-tex">x=2\\tag{4.12}</annotation></span></div>' +
    '</div></article>';
  const original = {blocks: [], macros: {}, assets: {}, figures: new Map(), unplacedFigures: []};
  const content: SectionContent = {original,
    references: {sections: new Map(), names: new Map([['(4.12)', {sectionId: 'section', anchor: 'original-equation'}]])},
    explained: {...original, claude: true, writtenAt: null, stale: false, citations: [],
      blocks: [{type: 'paragraph', id: 'mention', content: [{type: 'text', text: 'See (4.12) below.'}]},
        {type: 'equation', id: 'tagged', tex: 'x=2\\tag{4.12}'}]}};
  const found = findReaderSearchMatch(root, {hit: {...hit, kind: 'label', quote: '(4.12)'}, query: '(4.12)'}, content)!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="tagged"]'));
  expect(found.ranges).toHaveLength(0);
  const discovered = findReaderSearchMatch(root, {hit: {...hit, quote: '\\tag{4.12}'}, query: '(4.12)'}, content)!;
  expect(discovered.element).toBe(found.element);
});

it('keeps a Markdown tag example as code text and highlights its command before a prose mention', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Numbering</h1><div data-reader-mark-layer="explained">' +
    '<div data-reader-anchor="mention"><p>See (4.12) below.</p></div>' +
    '<div data-reader-anchor="example"><pre><code>$$\nx=2\\tag{4.12}\n$$</code></pre></div></div></article>';
  const original = {blocks: [], macros: {}, assets: {}, figures: new Map(), unplacedFigures: []};
  const content: SectionContent = {original, references: {names: new Map(), sections: new Map()},
    explained: {...original, claude: true, writtenAt: null, stale: false, citations: [],
      blocks: [{type: 'paragraph', id: 'mention', content: [{type: 'text', text: 'See (4.12) below.'}]},
        {type: 'code', id: 'example', text: '$$\nx=2\\tag{4.12}\n$$'}]}};
  const found = findReaderSearchMatch(root, {hit: {...hit, quote: '\\tag{4.12}'}, query: '(4.12)'}, content)!;
  expect(found.element).toBe(root.querySelector('[data-reader-anchor="example"]'));
  expect(found.ranges[0].startContainer).toBe(root.querySelector('code')!.firstChild);
  expect(found.ranges[0].toString()).toContain('\\tag{4.12');
});
