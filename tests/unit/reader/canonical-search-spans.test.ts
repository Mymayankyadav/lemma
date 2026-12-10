import {expect, it} from 'vitest';
import {searchSpans} from '../../../src/features/reader/tools/search';

it('maps a decomposed query to a precomposed source across collapsed whitespace', () => {
  const source = '🐟 रूप क़्त  और\tक़्त';
  const spans = searchSpans(source, 'क़्त और क़्त');
  expect(spans).toEqual([{start: 7, end: 18}]);
  expect(source.slice(spans[0].start, spans[0].end)).toBe('क़्त  और\tक़्त');
});

it('selects just the matched letter within a conjunct whose other letter expands in NFC', () => {
  expect(searchSpans('क़्त क्क़', 'त')).toEqual([{start: 2, end: 3}]);
  expect(searchSpans('क्क़', 'क्')).toEqual([{start: 0, end: 2}]);
  expect(searchSpans('क़्त्क़', 'त')).toEqual([{start: 2, end: 3}]);
  expect(searchSpans('क़्त', 'क')).toEqual([{start: 0, end: 1}]);
});

it('maps a reordered combining mark back to its original position', () => {
  expect(searchSpans('a\u0315\u0300\u0315', '\u0315')).toEqual([{start: 1, end: 2}, {start: 3, end: 4}]);
});
