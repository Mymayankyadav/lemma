import {expect, it} from 'vitest';
import {collectionCsv, httpUrl} from '../../src/features/life/web/collections';

it('quotes CSV text and makes formula-like website data inert in spreadsheets', () => {
  expect(collectionCsv([{position: 1, title: 'A "quoted" title', url: null, note: '  =SUM(1,2)'}]))
    .toBe('Title,URL,Note\r\n"A ""quoted"" title","","\'  =SUM(1,2)"\r\n');
  expect(httpUrl('javascript:alert(1)')).toBeUndefined();
  expect(httpUrl('https://user:password@example.test')).toBeUndefined();
});

it('exports declared columns in order with native numbers, booleans and empty cells', () => {
  const columns = [
    {name: 'Width (cm)', key: 'width_cm', type: 'number'},
    {name: 'Reviewed', key: 'reviewed', type: 'boolean'},
    {name: '=Source, label', key: 'source', type: 'text'},
    {name: 'Note', key: 'note', type: 'text'},
  ];
  expect(collectionCsv([
    {position: 1, title: 'Undeclared title', url: null, note: 'Legacy note',
      data: {source: '@field', width_cm: -12.5, reviewed: false, note: null}},
    {position: 2, title: null, url: null, note: 'Legacy note', data: {width_cm: 0, reviewed: true}},
  ], columns))
    .toBe('Width (cm),Reviewed,"\'=Source, label",Note\r\n-12.5,false,"\'@field",""\r\n0,true,"",""\r\n');
});

it('exports exact database numbers beyond JavaScript precision', () => {
  const data = JSON.parse('{"reference":9007199254740993}') as {reference: number};
  expect(data.reference).toBe(Number('9007199254740992'));
  expect(collectionCsv([
    {position: 1, title: null, url: null, note: '', data, number_text: {reference: '9007199254740993'}},
  ], [{name: 'Reference', key: 'reference', type: 'number'}])).toBe('Reference\r\n9007199254740993\r\n');
});
