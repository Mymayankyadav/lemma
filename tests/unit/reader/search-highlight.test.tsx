import {expect, it} from 'vitest';
import {findReaderSearchMatch} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import type {ReaderSearchHit} from '../../../src/features/reader/tools/search';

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

it('keeps a PDF result on its physical page when the selectable PDF layer is unavailable', () => {
  const root = document.createElement('div');
  root.innerHTML = '<article class="reader-section"><h1>Continuity</h1><div data-reader-mark-layer="original">' +
    '<div data-reader-anchor="p2" data-reader-mark-page="2"><p>Continuity on the earlier page.</p></div>' +
    '<div data-reader-anchor="p3" data-reader-mark-page="3"><p>Continuity on the requested page.</p></div>' +
    '</div></article>';
  const focus = {hit: {...hit, kind: 'page' as const, layer: 'original' as const, page: 3}, query: 'continuity'};
  expect(findReaderSearchMatch(root, focus)?.element).toBe(root.querySelector('[data-reader-anchor="p3"]'));
  root.querySelector('[data-reader-anchor="p3"]')!.remove();
  expect(findReaderSearchMatch(root, focus)).toBeUndefined();
});
