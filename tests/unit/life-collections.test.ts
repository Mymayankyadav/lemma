import {expect, it} from 'vitest';
import {collectionCsv, httpUrl} from '../../src/features/life/web/collections';

it('quotes CSV text and makes formula-like website data inert in spreadsheets', () => {
  expect(collectionCsv([{position: 1, title: 'A "quoted" title', url: null, note: '  =SUM(1,2)'}]))
    .toBe('Title,URL,Note\r\n"A ""quoted"" title","","\'  =SUM(1,2)"\r\n');
  expect(httpUrl('javascript:alert(1)')).toBeUndefined();
  expect(httpUrl('https://user:password@example.test')).toBeUndefined();
});
