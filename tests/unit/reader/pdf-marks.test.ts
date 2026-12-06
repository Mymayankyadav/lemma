import {expect, it} from 'vitest';
import type {ReaderMark} from '../../../src/data/reader';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import {quoteAnchor} from '../../../src/features/reader/tools/markAnchors';
import {resolveLayerMark} from '../../../src/features/reader/tools/markModel';
import {resolveMarkSurfaces} from '../../../src/features/reader/tools/markResolution';
import {indexMarkSurface, selectedMark} from '../../../src/features/reader/tools/markSurfaces';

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
