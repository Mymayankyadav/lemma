import {expect, it} from 'vitest';
import type {ReaderMark} from '../../../src/data/reader';
import {findMarkQuote, normalizeMarkText, quoteAnchor} from '../../../src/features/reader/tools/markAnchors';
import {filterMarks, layerMarkStatus, markPath, marksMarkdown, resolveLayerMark, sameMarkAnchor} from '../../../src/features/reader/tools/markModel';
import {indexMarkSurface, readMarkSurfaces, selectedMark, surfaceQuoteRange} from '../../../src/features/reader/tools/markSurfaces';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import {indexSections, type ReaderBook, type ReadingSection} from '../../../src/features/reader/shared/readingModel';

const section: ReadingSection = {id: 'section', parentId: null, ord: 1, title: 'Angles [1]', kind: 'section', minutes: {}};
const book: ReaderBook = {id: 'book', title: 'Complex analysis #2', returnTo: '/projects', pdf: false,
  structureVersion: 1, pageCount: null, sections: [section], position: null, progress: []};
const index = indexSections(book.sections);

const highlight: ReaderMark = {id: 'mark-a', source_id: 'book', section_id: 'section', layer: 'explained',
  kind: 'highlight', colour: 'pink', version: 2, note: null, anchor: {exact: 'angle', prefix: '', suffix: ''}};

it('records Unicode offsets and context, then relocates a duplicate quote by context after an insertion', () => {
  const original = '🧮 The first winding follows the loop. A second winding reverses orientation.';
  const from = original.indexOf('winding');
  const anchor = quoteAnchor(original, from, from + 'winding'.length, 3);
  expect(anchor).toEqual({exact: 'winding', prefix: '🧮 The first ',
    suffix: ' follows the loop. A second winding reverses orientation.', start: from - 1, end: from + 6, page: 3});
  const rewritten = 'Updated example. The second winding can vary. 🧮 The first winding follows the loop.';
  const moved = rewritten.lastIndexOf('winding');
  expect(findMarkQuote(rewritten, anchor)).toEqual({status: 'found', from: moved, to: moved + 7});
});

it('keeps a unique quote through a context rewrite and reports withdrawn or indistinguishable text', () => {
  const anchor = quoteAnchor('Opening selected theorem. Next paragraph.', 8, 24);
  expect(findMarkQuote('A new sentence includes the selected theorem here.', anchor)).toEqual({status: 'found', from: 28, to: 44});
  expect(findMarkQuote('Opening replaced theorem. Next paragraph.', anchor)).toEqual({status: 'missing'});
  expect(findMarkQuote('selected theorem or selected theorem', anchor)).toEqual({status: 'ambiguous'});
  expect(findMarkQuote('', {exact: '', prefix: '', suffix: '', page: 2})).toEqual({status: 'location'});
});

it('does not move a whole-word quote inside another word but preserves intentional partial selections', () => {
  const original = 'A finite set is compact.';
  const start = original.indexOf('set');
  const anchor = quoteAnchor(original, start, start + 3);
  expect(findMarkQuote('A subset of a compact space can be open.', anchor)).toEqual({status: 'missing'});
  expect(findMarkQuote('A setup is different.', anchor)).toEqual({status: 'missing'});
  expect(findMarkQuote('The set remains.', anchor)).toEqual({status: 'found', from: 4, to: 7});
  expect(findMarkQuote('A subset remains.', quoteAnchor('A subset is useful.', 5, 8))).toEqual({status: 'found', from: 5, to: 8});
  expect(findMarkQuote('A setup remains.', quoteAnchor('A setup routine.', 2, 5))).toEqual({status: 'found', from: 2, to: 5});
});

it('recognizes the same bookmark after PostgreSQL JSONB reorders its quote fields', () => {
  const anchor = quoteAnchor('Some text continues', 0, 9);
  const returned = JSON.parse('{"end":9,"exact":"Some text","start":0,"prefix":"","suffix":" continues"}');
  expect(sameMarkAnchor(anchor, returned)).toBe(true);
  expect(sameMarkAnchor(anchor, {...returned, page: 3})).toBe(false);
});

it('maps a cross-node selection to its normalized quote and back without changing inline markup', () => {
  const layer = document.createElement('div');
  layer.innerHTML = '<div class="reader-block"><p>🧮 See <em>cafe\u0301</em> across</p></div>' +
    '<div class="reader-block"><p>another block.</p></div>';
  document.body.append(layer);
  const selection = window.getSelection()!;
  try {
    const surface = indexMarkSurface(layer, 'crash');
    const first = layer.querySelector('em')!.firstChild!;
    const final = layer.querySelectorAll('p')[1].firstChild!;
    const range = document.createRange();
    range.setStart(first, 0);
    range.setEnd(final, 'another'.length);
    selection.addRange(range);
    const picked = selectedMark([surface], selection);
    expect(picked?.anchor).toEqual({exact: 'café across another', prefix: '🧮 See ', suffix: ' block.', start: 6, end: 25});
    expect(picked?.surface.layer).toBe('crash');
    const found = findMarkQuote(surface.text, picked!.anchor!);
    expect(found.status).toBe('found');
    if (found.status !== 'found') throw Error('Selection was lost');
    const painted = surfaceQuoteRange(surface, found.from, found.to)!;
    expect(painted.startContainer).toBe(first);
    expect(painted.endContainer).toBe(final);
    expect(painted.endOffset).toBe('another'.length);
    expect(layer.querySelector('em')?.textContent).toBe('cafe\u0301');
  } finally {
    selection.removeAllRanges();
    layer.remove();
  }
});

it('takes PDF quotes from selectable page text rather than controls and retains the displayed physical page', () => {
  const root = document.createElement('div');
  root.innerHTML = '<div data-reader-mark-layer="original" data-reader-mark-pdf><p>Page 3 of 3</p>' +
    '<div class="textLayer" aria-label="Selectable text for PDF page 3"><span>Proof</span><br><span>of compactness</span></div></div>';
  const [page] = readMarkSurfaces(root, 4);
  expect(page.text).toBe('Proof of compactness');
  expect(page.page).toBe(3);
  expect(surfaceQuoteRange(page, 0, 5, 2)).toBeNull();
  expect(surfaceQuoteRange(page, 0, 5, 3)?.toString()).toBe('Proof');
});

it('relocates a saved PDF quote across physical pages and links to its resolved page', () => {
  const mark = {...highlight, layer: 'original' as const, anchor: {exact: 'finite subcover', prefix: '', suffix: '', page: 2}};
  const original: SectionContent['original'] = {assets: {}, macros: {}, figures: new Map(), unplacedFigures: [], blocks: [
    {id: 'p2', type: 'paragraph', page: 2, content: [{type: 'text', text: 'The introduction was rewritten.'}]},
    {id: 'p3', type: 'paragraph', page: 3, content: [{type: 'text', text: 'A compact set admits a finite subcover.'}]},
  ]};
  const content = {original, references: {names: new Map(), sections: new Map()}};
  expect(resolveLayerMark(mark, content, true)).toEqual({status: 'found', page: 3});
  expect(markPath({...book, pdf: true}, mark, resolveLayerMark(mark, content, true).page))
    .toBe('/read/book/section?layer=original&page=3&mark=mark-a');
  expect(layerMarkStatus({...mark, anchor: {...mark.anchor, exact: 'withdrawn quote'}}, content, true)).toBe('unverified');
  expect(layerMarkStatus({...mark, anchor: {...mark.anchor, exact: 'withdrawn quote'}}, content, false)).toBe('missing');
});

it('maps normalized whitespace and Unicode to precise DOM boundaries within a long text run', () => {
  const element = document.createElement('div');
  element.textContent = ' \n🧮  cafe\u0301\t\tand   theorem.  ';
  const surface = indexMarkSurface(element, 'original');
  expect(surface.text).toBe('🧮 café and theorem.');
  const from = surface.text.indexOf('café'), to = surface.text.indexOf(' theorem');
  const range = surfaceQuoteRange(surface, from, to)!;
  expect(range.toString()).toBe('cafe\u0301\t\tand');
  const selection = window.getSelection()!;
  document.body.append(element);
  try {
    selection.removeAllRanges();
    selection.addRange(range);
    expect(selectedMark([surface], selection)?.anchor?.exact).toBe('café and');
  } finally {selection.removeAllRanges(); element.remove();}
});

it('captures and paints complete decomposed Hangul syllables after NFC normalization', () => {
  const element = document.createElement('div');
  element.textContent = '한글'.normalize('NFD');
  const surface = indexMarkSurface(element, 'original');
  expect(surface.text).toBe('한글');
  const range = surfaceQuoteRange(surface, 0, 1)!;
  expect(range.toString()).toBe('한'.normalize('NFD'));
  expect(range.endOffset).toBe(3);
  document.body.append(element);
  const selection = window.getSelection()!;
  try {
    selection.removeAllRanges(); selection.addRange(range);
    expect(selectedMark([surface], selection)?.anchor?.exact).toBe('한');
  } finally {selection.removeAllRanges(); element.remove();}
});

it('marks the primary Original heading and selections extending into the first paragraph', () => {
  const root = document.createElement('main');
  root.innerHTML = '<article data-reader-mark-layer="original"><div class="reader-mark-toolbar"><button>Bookmark</button></div>' +
    '<header><p data-reader-mark-ignore>2 min</p><h1>Reading the example</h1></header>' +
    '<div><p>The first paragraph explains it.</p></div></article>';
  document.body.append(root);
  const [surface] = readMarkSurfaces(root);
  expect(surface.text).toBe('Reading the example The first paragraph explains it.');
  const first = root.querySelector('h1')!.firstChild!, last = root.querySelector('article > div:last-child p')!.firstChild!;
  const range = document.createRange(); range.setStart(first, 0); range.setEnd(last, 9);
  const selection = window.getSelection()!;
  try {
    selection.removeAllRanges(); selection.addRange(range);
    const quote = selectedMark([surface], selection)?.anchor;
    expect(quote?.exact).toBe('Reading the example The first');
    const painted = surfaceQuoteRange(surface, 0, quote!.exact.length)!;
    expect(painted.startContainer).toBe(first);
    expect(painted.endContainer).toBe(last);
    expect(painted.endOffset).toBe(9);
  } finally {selection.removeAllRanges(); root.remove();}
});

it('selects a nested native PDF surface independently of the primary Original heading surface', () => {
  const root = document.createElement('main');
  root.innerHTML = '<article data-reader-mark-layer="original"><h1>Compactness</h1>' +
    '<div data-reader-mark-layer="original" data-reader-mark-pdf><div class="textLayer" aria-label="Selectable text for PDF page 2">A finite subcover.</div></div></article>';
  document.body.append(root);
  const surfaces = readMarkSurfaces(root);
  expect(surfaces.map(surface => surface.text)).toEqual(['Compactness', 'A finite subcover.']);
  const node = root.querySelector('.textLayer')!.firstChild!;
  const range = document.createRange(); range.selectNodeContents(node);
  const selection = window.getSelection()!;
  try {
    selection.removeAllRanges(); selection.addRange(range);
    expect(selectedMark(surfaces, selection)?.surface.page).toBe(2);
    expect(selectedMark(surfaces, selection)?.anchor?.exact).toBe('A finite subcover.');
  } finally {selection.removeAllRanges(); root.remove();}
});

it('checks marks across layer rewrites and exports all of a book’s marks as literal Markdown', () => {
  const blocks: SectionContent['original'] = {assets: {}, macros: {}, figures: new Map(), unplacedFigures: [], blocks: []};
  const explained = {...blocks, claude: true, writtenAt: null, stale: false, citations: [], blocks: [
    {id: 'new-block', type: 'paragraph' as const, content: [{type: 'text' as const, text: 'A completely rewritten introduction.'}]},
  ]};
  const content = {original: blocks, explained, references: {names: new Map(), sections: new Map()}};
  expect(layerMarkStatus(highlight, content, false)).toBe('missing');
  // Native PDF selections always record a physical page; this is a reading-title quote.
  expect(layerMarkStatus({...highlight, layer: 'original'}, content, true)).toBe('missing');
  expect(layerMarkStatus({...highlight, anchor: {exact: 'rewritten', prefix: '', suffix: ''}}, content, false)).toBe('found');
  const note: ReaderMark = {...highlight, id: 'note', layer: 'crash', kind: 'note', colour: null,
    note: 'Try **another proof**\n<script>', anchor: {exact: '⟲  a cycle', prefix: '', suffix: '', page: 3}};
  expect(filterMarks([highlight, note], 'highlight', 'pink')).toEqual([highlight]);
  expect(filterMarks([highlight, note], 'note', 'pink')).toEqual([]);
  expect(normalizeMarkText(note.anchor.exact)).toBe('⟲ a cycle');
  expect(markPath(book, note)).toBe('/read/book/section?layer=crash&page=3&mark=note');
  expect(marksMarkdown(book, index, [highlight, note], mark => layerMarkStatus(mark, content, false))).toContain(
    '# Complex analysis \\#2 — Marks\n\n## Angles \\[1\\]\n\n### Pink highlight · Explained\n\nQuote no longer found.\n\n> angle\n\n' +
    '### Note · Crash · p. 3\n\nQuote no longer found.\n\n> ⟲  a cycle\n\n> Try \\*\\*another proof\\*\\*\n> \\<script\\>');
});

it('exports a relocated PDF highlight with its resolved page while preserving the saved anchor', () => {
  const saved = {...highlight, layer: 'original' as const, anchor: {exact: 'angle', prefix: '', suffix: '', page: 2}};
  const original: SectionContent['original'] = {assets: {}, macros: {}, figures: new Map(), unplacedFigures: [], blocks: [
    {type: 'paragraph', id: 'moved', page: 3, content: [{type: 'text', text: 'The angle remains.'}]},
  ]};
  const content = {original, references: {names: new Map(), sections: new Map()}};
  const resolved = resolveLayerMark(saved, content, true);
  expect(resolved).toEqual({status: 'found', page: 3});
  expect(marksMarkdown(book, index, [saved], () => resolved.status, () => resolved.page)).toContain(
    '### Pink highlight · Original · p. 3\n\n> angle');
  expect(saved.anchor.page).toBe(2);
});

it('keeps saved adjacent equation-number quotes found when their section is offscreen', () => {
  const mark = {...highlight, anchor: {exact: '(3.1)(3.2)', prefix: '', suffix: ''}};
  const original: SectionContent['original'] = {assets: {}, macros: {}, figures: new Map(), unplacedFigures: [], blocks: []};
  const explained: NonNullable<SectionContent['explained']> = {...original, claude: true, writtenAt: null, stale: false, citations: [], blocks: [
    {type: 'equation', id: 'aligned', tex: 'a=b\\\\c=d', rows: [{number: '3.1'}, {number: '3.2'}]},
  ]};
  expect(resolveLayerMark(mark, {original, explained, references: {names: new Map(), sections: new Map()}}, false).status).toBe('found');
});

it('resolves a selection across two rendered equation numbers after leaving its surface', () => {
  const layer = document.createElement('article');
  layer.innerHTML = '<div class="reader-equation"><div class="reader-equation-formula">a=b c=d</div>' +
    '<div class="reader-equation-numbers"><span class="reader-equation-number">(3.1)</span>' +
    '<span class="reader-equation-number">(3.2)</span></div></div>';
  document.body.append(layer);
  const selection = window.getSelection()!;
  try {
    const spans = layer.querySelectorAll('.reader-equation-number');
    const range = document.createRange();
    range.setStart(spans[0].firstChild!, 0);
    range.setEnd(spans[1].firstChild!, 5);
    selection.removeAllRanges(); selection.addRange(range);
    const surface = indexMarkSurface(layer, 'explained');
    const picked = selectedMark([surface], selection)!;
    expect(picked.anchor.exact).toBe('(3.1)(3.2)');
    expect(findMarkQuote(surface.text, picked.anchor).status).toBe('found');
    const original: SectionContent['original'] = {assets: {}, macros: {}, figures: new Map(), unplacedFigures: [], blocks: []};
    const explained: NonNullable<SectionContent['explained']> = {...original, claude: true, writtenAt: null, stale: false, citations: [], blocks: [
      {type: 'equation', id: 'aligned', text: 'a=b c=d', rows: [{number: '3.1'}, {number: '3.2'}]},
    ]};
    layer.remove();
    expect(resolveLayerMark({...highlight, anchor: picked.anchor},
      {original, explained, references: {names: new Map(), sections: new Map()}}, false).status).toBe('found');
  } finally {selection.removeAllRanges(); layer.remove();}
});

it('resolves an unchanged fallback Original heading when its section is no longer mounted', () => {
  const original: SectionContent['original'] = {assets: {}, macros: {}, figures: new Map(), unplacedFigures: [], blocks: [
    {type: 'paragraph', id: 'statement', content: [{type: 'text', text: 'Every compact metric space is complete.'}]},
  ]};
  const content = {original, references: {names: new Map(), sections: new Map()}};
  const title = 'Compactness lemma';
  const heading = {...highlight, layer: 'original' as const, anchor: quoteAnchor(title + ' Every compact metric space is complete.', 0, title.length)};
  expect(layerMarkStatus(heading, content, false, title)).toBe('found');
  expect(layerMarkStatus(heading, content, false, 'Rewritten heading')).toBe('missing');
  expect(layerMarkStatus(heading, content, true, 'Rewritten heading')).toBe('missing');
  const spanning = {...heading, anchor: quoteAnchor(title + ' Every compact metric space is complete.', 0, title.length + 14)};
  expect(layerMarkStatus(spanning, content, false, title)).toBe('found');
  expect(layerMarkStatus({...heading, layer: 'explained'}, {...content, explained: {...original,
    claude: true, writtenAt: null, stale: false, citations: []}}, false, title)).toBe('missing');
});
