// @vitest-environment jsdom
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { documentPages, structureRows } from '../../../src/features/reader/library/structure';
import { parseReaderDocument } from '../../../src/reader/doc';

it('preserves EPUB table captions in the Reader structure and searchable source pages', async () => {
  const bytes = new Uint8Array(await readFile('tests/fixtures/reader/book.epub'));
  const document = await parseReaderDocument(new File([bytes], 'book.epub', { type: 'application/epub+zip' }));
  expect(document.warnings).toEqual([]);
  const caption = 'Measurements at *noon*';
  const sections = await structureRows(document, 'epub-source');
  expect(sections.some(section => section.body?.includes(`${caption}\n\n|`))).toBe(true);
  expect(documentPages(document).pages.some(page => page.body.includes(caption))).toBe(true);
});
