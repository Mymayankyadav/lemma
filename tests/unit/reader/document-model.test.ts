import {expect, it} from 'vitest';
import {bookReferences, indexOriginal} from '../../../src/features/reader/shared/documentModel';
import {indexSections, resolveReadingVisit} from '../../../src/features/reader/shared/readingModel';
import {DocumentBuilder} from '../../../src/reader/doc/document';
import {buildEpub} from '../../../src/reader/doc/epub';
import {readEpubMarkup} from '../../../src/reader/doc/epub-dom';

it('matches separate EPUB chapters that reuse a fragment and preserves each qualified link', async () => {
  const chapter = (title: string, body: string) =>
    `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1 id="intro">${title}</h1><p>${body}</p></body></html>`;
  const members = {
    'META-INF/container.xml': '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>' +
      '<rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/book.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><manifest>' +
      '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
      '<item id="vectors" href="a.xhtml" media-type="application/xhtml+xml"/>' +
      '<item id="limits" href="b.xhtml" media-type="application/xhtml+xml"/>' +
      '</manifest><spine><itemref idref="vectors"/><itemref idref="limits"/></spine></package>',
    'OEBPS/nav.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>' +
      '<nav epub:type="toc"><ol><li><a href="a.xhtml#intro">Vectors</a></li>' +
      '<li><a href="b.xhtml#intro">Limits</a></li></ol></nav></body></html>',
    'OEBPS/a.xhtml': chapter('Vectors', 'Displacement has a direction.'),
    'OEBPS/b.xhtml': chapter('Limits', 'A function approaches a value.'),
  };
  const encoder = new TextEncoder();
  const files = new Map(Object.entries(members).map(([path, content]) => [path, encoder.encode(content)]));
  const builder = new DocumentBuilder('epub');
  await buildEpub(files, builder, readEpubMarkup);
  const doc = builder.finish();
  expect(doc.warnings).toEqual([]);
  expect(doc.sections.map(({label}) => label)).toEqual(['intro', 'intro']);
  const rows = doc.sections.map((section, ord) => ({
    id: 'row-' + ord, anchor: section.label, title: section.title, kind: section.kind,
    parentId: null, ord, minutes: {},
  }));

  const indexed = indexOriginal(doc, [...rows].reverse());
  expect(indexed.originals.get(rows[0].id)).toBe(doc.sections[0]);
  expect(indexed.originals.get(rows[1].id)).toBe(doc.sections[1]);
  expect(indexOriginal(doc, [rows[1]]).originals.get(rows[1].id)).toBe(doc.sections[1]);

  const {names} = bookReferences(rows, indexed);
  expect(names.get('OEBPS/a.xhtml#intro')?.sectionId).toBe(rows[0].id);
  expect(names.get('OEBPS/b.xhtml#intro')?.sectionId).toBe(rows[1].id);
  expect(names.has('intro')).toBe(false);
  const contents = indexSections(rows);
  expect(resolveReadingVisit(contents, null, 'intro', new URLSearchParams()).section).toBeUndefined();
  expect(resolveReadingVisit(contents, null, rows[1].id, new URLSearchParams()).section).toBe(rows[1]);

  const secondChapter = doc.sections[1];
  const sharedTitle = {...doc, sections: [{...doc.sections[0], title: secondChapter.title}, secondChapter]};
  const savedById = {...rows[1], anchor: secondChapter.id};
  expect(indexOriginal(sharedTitle, [savedById]).originals.get(savedById.id)).toBe(secondChapter);
});
