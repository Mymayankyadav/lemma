import {expect, it} from 'vitest';
import type {ReaderMark} from '../../../src/data/reader';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import type {ReadingSection} from '../../../src/features/reader/shared/readingModel';
import {markContextScore, quoteAnchor} from '../../../src/features/reader/tools/markAnchors';
import {resolveLayerMark} from '../../../src/features/reader/tools/markModel';
import {resolveMarkLocation, resolveMarkSurfaces, resolvePdfMark} from '../../../src/features/reader/tools/markResolution';
import {currentMarkLocation, indexMarkSurface, selectedMark} from '../../../src/features/reader/tools/markSurfaces';

const mark: ReaderMark = {id: 'mark', source_id: 'book', section_id: 'section', layer: 'original',
  kind: 'highlight', colour: 'blue', note: null, version: 1, anchor: {exact: '', prefix: '', suffix: ''}};
function content(pages: [number, string][]): SectionContent {
  return {references: {names: new Map(), sections: new Map()}, original: {
    assets: {}, macros: {}, figures: new Map(), unplacedFigures: [],
    blocks: pages.map(([page, text]) => ({type: 'paragraph', id: 'page-' + page, page, content: [{type: 'text', text}]})),
  }};
}
function nativePage(page: number, text: string) {
  const element = document.createElement('div');
  element.textContent = text;
  return indexMarkSurface(element, 'original', page);
}

it('does not call a native PDF quote missing when the transcription dehyphenates its words', () => {
  const selected = {...mark, anchor: quoteAnchor('A com- pact set admits a finite subcover.', 0, 15, 2)};
  const transcribed = content([[2, 'A compact set admits a finite subcover.']]);
  expect(resolveLayerMark(selected, transcribed, true).status).toBe('unverified');
  expect(resolveMarkSurfaces([selected], 'section', [], transcribed, true).get(mark.id)?.status).toBe('unverified');
});

it('uses the saved PDF page to disambiguate equal quotes without treating a page-local offset as global', () => {
  const line = 'Same line. Repeated theorem. Same ending.';
  const at = line.indexOf('Repeated theorem');
  const selected = {...mark, anchor: quoteAnchor(line, at, at + 'Repeated theorem'.length, 3)};
  expect(resolveLayerMark(selected, content([[2, line], [3, line]]), true)).toEqual({status: 'found', page: 3});
  // A stronger context on another page still follows a rewrite.
  expect(resolveLayerMark(selected, content([[2, line], [3, 'Wrong start. Repeated theorem. Wrong ending.']]), true))
    .toEqual({status: 'found', page: 2});
});

it('keeps PDF status unverified when native text unmounts or another page is displayed', () => {
  const text = 'A com- pact set admits a finite subcover.';
  const selected = {...mark, anchor: quoteAnchor(text, 0, 15, 2)};
  const transcribed = content([[2, 'A compact set admits a finite subcover.']]);
  expect(resolveMarkSurfaces([selected], 'section', [nativePage(2, text)], transcribed, true).get(mark.id)?.status).toBe('found');
  expect(resolveMarkSurfaces([selected], 'section', [nativePage(3, 'The proof follows.')], transcribed, true).get(mark.id)?.status)
    .toBe('unverified');
  expect(resolveMarkSurfaces([selected], 'section', [nativePage(2, 'A compact set admits a finite subcover.')], transcribed, true)
    .get(mark.id)?.status).toBe('unverified');
});

it('paints the selected physical PDF page when another page repeats the same passage', () => {
  const line = 'Same line. Repeated theorem. Same ending.';
  const at = line.indexOf('Repeated theorem');
  const selected = {...mark, anchor: quoteAnchor(line, at, at + 'Repeated theorem'.length, 3)};
  const second = nativePage(2, line), third = nativePage(3, line);
  const found = resolveMarkSurfaces([selected], 'section', [second, third], content([[2, line], [3, line]]), true).get(mark.id)!;
  expect(found.page).toBe(3);
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(third.element.firstChild);
});

it('uses the same page-local quote offsets in selectable PDF text and the multi-page reading text', () => {
  const line = 'Same line. Repeated theorem. Same ending.';
  const at = line.indexOf('Repeated theorem');
  const root = document.createElement('div');
  root.innerHTML = '<p data-reader-mark-page="2">' + line + '</p><p data-reader-mark-page="3">' + line + '</p>';
  document.body.append(root);
  const surface = indexMarkSurface(root, 'original');
  const node = root.lastChild!.firstChild!;
  const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + 'Repeated theorem'.length);
  const selection = window.getSelection()!;
  try {
    selection.removeAllRanges(); selection.addRange(range);
    const anchor = selectedMark([surface], selection)!.anchor!;
    expect(anchor).toEqual(quoteAnchor(line, at, at + 'Repeated theorem'.length, 3));
    const selected = {...mark, anchor};
    const found = resolveMarkSurfaces([selected], 'section', [surface], content([[2, line], [3, line]]), true).get(mark.id)!;
    expect(found.ranges).toHaveLength(1);
    expect(found.ranges[0].startContainer).toBe(node);
  } finally {selection.removeAllRanges(); root.remove();}
});

it('keeps a native quote on its saved page when transcription cannot resolve a repeated running header', () => {
  const text = 'Running header. A com- pact set.';
  const selected = {...mark, anchor: quoteAnchor(text, 0, 14, 2)};
  const transcribed = content([[2, 'A compact set.'], [3, 'The proof follows.']]);
  const third = nativePage(3, text);
  const resolved = resolveMarkSurfaces([selected], 'section', [third], transcribed, true).get(mark.id)!;
  expect(resolved.status).toBe('unverified');
  expect(resolved.page).toBe(2);
  expect(resolved.ranges).toHaveLength(0);
  expect(resolvePdfMark(selected, {pageCount: 3, pages: new Map([[3, text]])})).toBeUndefined();
  const section: ReadingSection = {id: 'section', parentId: null, ord: 0, kind: 'section', title: 'Running header', minutes: {}};
  const titled = resolveMarkSurfaces([selected], 'section', [third], content([[3, 'The proof follows.']]), true, {section}).get(mark.id)!;
  expect(titled.page).toBe(2);
  expect(titled.ranges).toHaveLength(0);
});

it('flags a removed PDF quote only after complete native page evidence also rules it out', () => {
  const selected = {...mark, anchor: quoteAnchor('The original theorem.', 0, 20, 1)};
  const replacement = 'A replacement argument.';
  const transcribed = content([[1, replacement]]);
  expect(resolveMarkLocation(selected, transcribed, true).status).toBe('unverified');
  const evidence = {pageCount: 1, pages: new Map([[1, replacement]])};
  expect(resolvePdfMark(selected, evidence)).toEqual({status: 'missing'});
  expect(resolveMarkLocation(selected, undefined, true, undefined, evidence).status).toBe('unverified');
  expect(resolveMarkLocation(selected, transcribed, true, undefined, evidence).status).toBe('missing');
  expect(resolveMarkSurfaces([selected], 'section', [], transcribed, true, {evidence}).get(mark.id)?.status).toBe('missing');
  expect(resolveMarkLocation(selected, content([[1, 'The original theorem.']]), true, undefined, evidence).status).toBe('found');
});

it('requires complete native coverage before relocating a PDF-only quotation to another page', () => {
  const text = 'A com- pact set admits a finite subcover.';
  const selected = {...mark, anchor: quoteAnchor(text, 0, 15, 2)};
  const pages = new Map([[3, text]]);
  expect(resolvePdfMark(selected, {pageCount: 3, pages}, {pageFrom: 2, pageTo: 3})).toBeUndefined();
  pages.set(2, 'The introduction was replaced.');
  expect(resolvePdfMark(selected, {pageCount: 3, pages}, {pageFrom: 2, pageTo: 3})).toEqual({status: 'found', page: 3});
  pages.set(2, text);
  expect(resolvePdfMark(selected, {pageCount: 3, pages}, {pageFrom: 2, pageTo: 3})).toEqual({status: 'found', page: 2});
});

it('keeps a stronger transcribed quote instead of relocating it to unrelated native text', () => {
  const quote = 'A continuous function is bounded.';
  const original = 'Statement. ' + quote + ' This is our hypothesis.';
  const unrelated = 'Exercise. ' + quote + ' Find a counterexample.';
  const selected = {...mark, anchor: quoteAnchor(original, original.indexOf(quote), original.indexOf(quote) + quote.length, 2)};
  const saved = JSON.stringify(selected.anchor);
  const section: ReadingSection = {id: 'section', parentId: null, ord: 0, kind: 'section', title: 'Continuity',
    minutes: {}, pageFrom: 2, pageTo: 3};
  const transcribed = content([[2, original], [3, unrelated]]);
  const evidence = {pageCount: 3, pages: new Map([[2, 'A scanned statement with no selectable text.'], [3, unrelated]])};
  expect(resolvePdfMark(selected, evidence, section)).toEqual({status: 'found', page: 3});
  expect(resolveMarkLocation(selected, transcribed, true, section, evidence)).toEqual({status: 'found', page: 2});
  const revised = content([[2, 'Revised statement. ' + quote + ' This is our hypothesis.'], [3, unrelated]]);
  expect(resolveMarkLocation(selected, revised, true, section, evidence)).toEqual({status: 'found', page: 2});
  // A matching native context still follows a real relocation when the OCR context has changed.
  const relocated = {pageCount: 3, pages: new Map([[2, unrelated], [3, original]])};
  expect(resolveMarkLocation(selected, content([[2, unrelated]]), true, section, relocated)).toEqual({status: 'found', page: 3});
  expect(JSON.stringify(selected.anchor)).toBe(saved);
});

it('paints the unchanged OCR passage while an unrelated native copy is mounted on another page', () => {
  const quote = 'A continuous function is bounded.';
  const original = 'Statement. ' + quote + ' This is our hypothesis.';
  const unrelated = 'Exercise. ' + quote + ' Find a counterexample.';
  const selected = {...mark, anchor: quoteAnchor(original, original.indexOf(quote), original.indexOf(quote) + quote.length, 2)};
  const element = document.createElement('div');
  element.innerHTML = '<p data-reader-mark-page="2">' + original + '</p>';
  const surface = indexMarkSurface(element, 'original');
  const evidence = {pageCount: 3, pages: new Map([[1, ''], [2, ''], [3, unrelated]])};
  const found = resolveMarkSurfaces([selected], 'section', [surface, nativePage(3, unrelated)],
    content([[2, original]]), true, {evidence}).get(mark.id)!;
  expect(found.page).toBe(2);
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(element.querySelector('p')!.firstChild);
  expect(found.ranges[0].toString()).toBe(quote);
});

it('paints the strongest matching context for same-page OCR and native copies', () => {
  const quote = 'A continuous function is bounded.';
  const statement = 'Statement. ' + quote + ' This is our hypothesis.';
  const exercise = 'Exercise. ' + quote + ' Find a counterexample.';
  const at = statement.indexOf(quote);
  const anchor = quoteAnchor(statement, at, at + quote.length, 2);
  const selected = {...mark, anchor};
  const score = (text: string) => markContextScore(text, anchor, text.indexOf(quote), text.indexOf(quote) + quote.length);
  expect([score(statement), score(exercise)]).toEqual([33, 1]);

  function resolve(ocr: string, paper: string, expected: 'ocr' | 'native') {
    const element = document.createElement('div');
    element.innerHTML = '<p data-reader-mark-page="2">' + ocr + '</p>';
    const transcript = indexMarkSurface(element, 'original');
    const native = nativePage(2, paper);
    const evidence = {pageCount: 2, pages: new Map([[1, ''], [2, paper]])};
    const parsed = content([[2, ocr]]);
    const bestNode = expected === 'ocr' ? element.querySelector('p')!.firstChild : native.element.firstChild;
    for (const surfaces of [[transcript, native], [native, transcript]]) {
      const found = resolveMarkSurfaces([selected], 'section', surfaces, parsed, true, {evidence}).get(mark.id)!;
      expect(found.page).toBe(2);
      expect(found.ranges).toHaveLength(1);
      expect(found.ranges[0].startContainer).toBe(bestNode);
      expect(found.ranges[0].toString()).toBe(quote);
    }
    const nativeOnly = resolveMarkSurfaces([selected], 'section', [native], parsed, true, {evidence}).get(mark.id)!;
    expect(nativeOnly.ranges.map(range => range.startContainer)).toEqual(expected === 'native' ? [bestNode] : []);
  }

  resolve(statement, exercise, 'ocr');
  resolve(exercise, statement, 'native');
});

it('preserves verified physical fragments when a quote crosses a new page break', () => {
  const original = 'The continuous function is bounded.';
  const selected = {...mark, anchor: quoteAnchor(original, 4, 23, 1)};
  const first = 'A continuous example. The continuous';
  const second = 'function is bounded. Another function.';
  const evidence = {pageCount: 2, pages: new Map([[1, first], [2, second]])};
  const transcribed = content([[1, first], [2, second]]);
  const expected = [[1, 'continuous', false, true], [2, 'function', true, false]];
  for (const result of [resolvePdfMark(selected, evidence), resolveLayerMark(selected, transcribed, true),
    resolveMarkLocation(selected, transcribed, true, undefined, evidence)]) {
    expect(result?.status).toBe('found');
    expect(result?.page).toBe(1);
    expect(result?.fragments?.map(fragment => [fragment.page, fragment.anchor.exact, fragment.atStart, fragment.atEnd])).toEqual(expected);
  }
  expect(selected.anchor.exact).toBe('continuous function');
  expect(resolveLayerMark(selected, content([[1, first], [3, second]]), true).status).toBe('unverified');
  const interrupted = {pageCount: 3, pages: new Map([[1, first], [2, ''], [3, second]])};
  expect(resolvePdfMark(selected, interrupted)?.status).toBe('unverified');
  expect(resolveMarkLocation(selected, content([[1, first], [3, second]]), true, undefined, interrupted).status).toBe('unverified');
});

it('paints repaginated quote fragments at their verified page edges on native and transcription surfaces', () => {
  const original = 'The continuous function is bounded.';
  const selected = {...mark, anchor: quoteAnchor(original, 4, 23, 1)};
  const first = 'A continuous example. The continuous', second = 'function is bounded. Another function.';
  const transcribed = content([[1, first], [2, second]]);
  const evidence = {pageCount: 2, pages: new Map([[1, first], [2, second]])};
  const one = nativePage(1, first), two = nativePage(2, second);
  for (const [surface, exact, from] of [[one, 'continuous', first.lastIndexOf('continuous')], [two, 'function', 0]] as const) {
    const found = resolveMarkSurfaces([selected], 'section', [surface], transcribed, true, {evidence}).get(mark.id)!;
    expect(found.status).toBe('found');
    expect(found.ranges).toHaveLength(1);
    expect(found.ranges[0].toString()).toBe(exact);
    expect(found.ranges[0].startOffset).toBe(from);
  }
  const root = document.createElement('div');
  root.innerHTML = '<p data-reader-mark-page="1">' + first + '</p><p data-reader-mark-page="2">' + second + '</p>';
  const found = resolveMarkSurfaces([selected], 'section', [indexMarkSurface(root, 'original')], transcribed, true, {evidence}).get(mark.id)!;
  expect(found.ranges.map(range => range.toString())).toEqual(['continuous', 'function']);
  expect(found.ranges[0].startContainer).toBe(found.ranges[0].endContainer);
  expect(found.ranges[1].startContainer).toBe(found.ranges[1].endContainer);
  const interior = nativePage(1, first + ' continues here.');
  expect(resolveMarkSurfaces([selected], 'section', [interior], transcribed, true, {evidence}).get(mark.id)?.ranges).toEqual([]);
  const blankNative = {pageCount: 2, pages: new Map([[1, ''], [2, '']])};
  expect(resolveMarkSurfaces([selected], 'section', [indexMarkSurface(root, 'original')], transcribed, true,
    {evidence: blankNative}).get(mark.id)?.ranges.map(range => range.toString())).toEqual(['continuous', 'function']);
});

it('does not let an incomplete page join hide a later real quote', () => {
  const original = 'The continuous function is bounded.';
  const selected = {...mark, anchor: quoteAnchor(original, 4, 23, 1)};
  const pages: [number, string][] = [[1, 'The continuous'], [3, 'function is bounded.'],
    [4, 'Here a continuous function maps a set.']];
  const transcribed = content(pages);
  expect(resolveLayerMark(selected, transcribed, true)).toEqual({status: 'found', page: 4});
  const blankNative = {pageCount: 4, pages: new Map([1, 2, 3, 4].map(page => [page, '']))};
  expect(resolveMarkLocation(selected, transcribed, true, undefined, blankNative)).toEqual({status: 'found', page: 4});
  const native = {pageCount: 4, pages: new Map([[2, ''], ...pages])};
  expect(resolvePdfMark(selected, native)).toEqual({status: 'found', page: 4});
});

it('verifies all PDF pages when the saved-page copy no longer has the selected context', () => {
  const quote = 'Every compact metric space is complete.';
  const original = 'Consequences of the proof. ' + quote + ' This follows from sequential compactness.';
  const sidebar = 'Recall for the next chapter. ' + quote + ' The exercises give related examples.';
  const selected = {...mark, anchor: quoteAnchor(original, original.indexOf(quote), original.indexOf(quote) + quote.length, 2)};
  const section: ReadingSection = {id: 'section', parentId: null, ord: 0, kind: 'section',
    title: 'Compactness', minutes: {}, pageFrom: 2, pageTo: 3};
  const evidence = {pageCount: 3, pages: new Map([[2, sidebar]])};
  expect(resolvePdfMark(selected, evidence, section)).toBeUndefined();
  expect(resolvePdfMark(selected, {...evidence, pages: new Map([[2, original]])}, section)).toEqual({status: 'found', page: 2});
  const noContext = {...selected, anchor: {exact: quote, prefix: '', suffix: '', page: 2}};
  expect(resolvePdfMark(noContext, evidence, section)).toBeUndefined();
  evidence.pages.set(3, original);
  expect(resolvePdfMark(selected, evidence, section)).toEqual({status: 'found', page: 3});
  expect(resolveMarkLocation(selected, content([[2, sidebar]]), true, section, evidence)).toEqual({status: 'found', page: 3});
});

it('keeps a newly selected native page ahead of an incomplete transcription on another page', () => {
  const text = 'A proof uses a finite subcover. More follows.';
  const from = text.indexOf('finite subcover');
  const selected = {...mark, anchor: quoteAnchor(text, from, from + 'finite subcover'.length, 2)};
  const transcribed = content([[2, 'The transcript omitted that line.'], [3, 'We also use a finite subcover here.']]);
  const found = resolveMarkSurfaces([selected], 'section', [nativePage(2, text)], transcribed, true).get(mark.id)!;
  expect(found.status).toBe('found');
  expect(found.page).toBe(2);
  expect(found.ranges).toHaveLength(1);
  expect(resolveMarkLocation(selected, transcribed, true)).toEqual({status: 'unverified', page: 2});
  expect(resolveMarkLocation(selected, transcribed, true, undefined, {pageCount: 3, pages: new Map([[2, text]])}))
    .toEqual({status: 'found', page: 2});
});

it('bookmarks the displayed physical page without a selection and can use its OCR when native text is blank', () => {
  const heading = document.createElement('article'); heading.innerHTML = '<h1>Compactness</h1>';
  const title = indexMarkSurface(heading, 'original');
  const third = nativePage(3, 'The proof on page three.');
  expect(currentMarkLocation([title, third], 'original', 3)).toEqual(quoteAnchor(third.text, 0, third.text.length, 3));
  expect(currentMarkLocation([title, third], 'original', 4, true).page).toBe(3);
  expect(currentMarkLocation([title], 'original', 3, true)).toEqual({exact: '', prefix: '', suffix: '', page: 3});
  const transcribed = document.createElement('div'); transcribed.innerHTML = '<p data-reader-mark-page="3">The OCR proof.</p>';
  const ocr = currentMarkLocation([title, nativePage(3, ''), indexMarkSurface(transcribed, 'original')], 'original', 3, true);
  expect(ocr.exact).toBe('The OCR proof.');
  expect(ocr.page).toBe(3);
});

it('does not treat a synthetic title as proof that a removed native PDF quote is still present', () => {
  const selected = {...mark, anchor: quoteAnchor('Compactness', 0, 11, 1)};
  const section: ReadingSection = {id: 'section', parentId: null, ord: 0, kind: 'section', title: 'Compactness', minutes: {}};
  const replaced = content([[1, 'The rewritten proof.']]);
  const evidence = {pageCount: 1, pages: new Map([[1, 'The rewritten proof.']])};
  expect(resolveMarkLocation(selected, replaced, true, section, evidence).status).toBe('missing');
  expect(resolveMarkLocation({...selected, anchor: {...selected.anchor, page: undefined}}, replaced, true, section, evidence).status).toBe('found');
});

it('excludes outline headings and unpaged DOM titles from physical PDF quote evidence', () => {
  const selected = {...mark, anchor: quoteAnchor('Compactness', 0, 11, 1)};
  const section: ReadingSection = {id: 'section', parentId: null, ord: 0, kind: 'section', title: 'Compactness', minutes: {}};
  const replaced = content([[1, 'The rewritten proof.']]);
  replaced.original.blocks.unshift({type: 'heading', id: 'outline-heading', page: 1, level: 1,
    content: [{type: 'text', text: section.title}]});
  const root = document.createElement('article');
  root.innerHTML = '<h1>Compactness</h1><p data-reader-mark-page="1">The rewritten proof.</p>';
  const surface = indexMarkSurface(root, 'original');
  const pending = resolveMarkSurfaces([selected], 'section', [surface], replaced, true, {section}).get(mark.id)!;
  expect(pending.status).toBe('unverified');
  expect(pending.ranges).toHaveLength(0);
  const evidence = {pageCount: 1, pages: new Map([[1, 'The rewritten proof.']])};
  expect(resolveMarkLocation(selected, replaced, true, section, evidence).status).toBe('missing');
  const title = {...selected, anchor: {...selected.anchor, page: undefined}};
  const unpaged = resolveMarkSurfaces([title], 'section', [surface], replaced, true, {section, evidence}).get(mark.id)!;
  expect(unpaged.ranges[0].startContainer).toBe(root.querySelector('h1')!.firstChild);
});

it('paints only the resolved physical page while preserving unpaged selections across pages', () => {
  const original = 'Saved context. Compactness follows.';
  const changed = 'Changed context. Compactness follows.';
  const start = original.indexOf('Compactness');
  const selected = {...mark, anchor: quoteAnchor(original, start, start + 11, 1)};
  const root = document.createElement('article');
  root.innerHTML = '<h1>Compactness</h1><p data-reader-mark-page="1">' + changed +
    '</p><p data-reader-mark-page="2">' + original + '</p>';
  const surface = indexMarkSurface(root, 'original');
  const transcribed = content([[1, changed], [2, original]]);
  const evidence = {pageCount: 2, pages: new Map([[1, original]])};
  const found = resolveMarkSurfaces([selected], 'section', [surface], transcribed, true, {evidence}).get(mark.id)!;
  expect(found.page).toBe(1);
  expect(found.ranges).toHaveLength(1);
  expect(found.ranges[0].startContainer).toBe(root.querySelector('p')!.firstChild);
  const across = 'follows. Saved context.';
  const from = surface.text.indexOf(across);
  const unpaged = {...mark, anchor: quoteAnchor(surface.text, from, from + across.length)};
  const spanning = resolveMarkSurfaces([unpaged], 'section', [surface], transcribed, true).get(mark.id)!;
  expect(spanning.ranges).toHaveLength(1);
  expect(spanning.ranges[0].startContainer).toBe(root.querySelector('p')!.firstChild);
  expect(spanning.ranges[0].endContainer).toBe(root.querySelectorAll('p')[1].firstChild);
});
