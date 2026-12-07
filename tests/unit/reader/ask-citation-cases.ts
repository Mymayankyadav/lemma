import assert from 'node:assert/strict';
import {parseReaderDocument, type ReaderDocument, type ReaderSection} from '../../../src/reader/doc';
import {MAX_PAGE_CHARS, splitTextSource, type TextKind} from '../../../src/pdf/text-source';
import {textCitationTargets} from '../../../src/features/reader/ask/citations';
import {originalCitation} from '../../../src/features/reader/ask/model';
import type {LiveReadingBook} from '../../../src/features/reader/shared/liveReader';
import {indexSections, resolveReadingVisit, sectionPath} from '../../../src/features/reader/shared/readingModel';

function bookFor(document: ReaderDocument, source: ReturnType<typeof splitTextSource>, kind: TextKind): LiveReadingBook {
  const book: LiveReadingBook = {
    id: 'book', ownerId: 'owner', title: 'Imported text', returnTo: '/read', pdf: false,
    structureVersion: 1, pageCount: source.pageCount, sections: [], progress: [], position: null,
    source: {filename: 'source.' + kind, storage_path: null, outline: source.outline, has_text: true, projects: null, version: 1},
  };
  function walk(sections: ReaderSection[], parentId: string | null) {
    for (const section of sections) {
      const id = 'stored-' + section.id;
      book.sections.push({id, parentId, ord: book.sections.length, kind: section.kind, title: section.title,
        anchor: section.label ?? section.id, pageFrom: null, pageTo: null, minutes: section.minutes});
      walk(section.children, id);
    }
  }
  walk(document.sections, null);
  return book;
}

export function registerCitationCases(test: (name: string, body: () => Promise<void>) => unknown) {
  for (const [kind, text] of [
    ['md', '# First\n\nFirst chapter.\n\n# Second\n\nSecond chapter.'],
    ['tex', '\\chapter{First}\nFirst chapter.\n\\chapter{Second}\nSecond chapter.'],
  ] as const) test(`Ask opens virtual p. 2 at the second ${kind} chapter's original block`, async () => {
    const source = splitTextSource(text, kind);
    const document = await parseReaderDocument(new File([source.pages.map(page => page.body).join('\n\n')], 'source.' + kind));
    const book = bookFor(document, source, kind);
    const targets = await textCitationTargets(book, source.pages);
    const second = book.sections.find(section => section.title === 'Second')!;
    const secondOriginal = document.sections.find(section => section.title === 'Second')!;
    assert.ok(book.sections.every(section => section.pageFrom === null && section.pageTo === null));
    const index = indexSections(book.sections);
    const citation = originalCitation({kind: 'page', page: 2}, index, book.sections[0], false, targets)!;
    assert.deepEqual(citation, {sectionId: second.id, anchor: secondOriginal.blocks[0].id, label: 'p. 2'});
    const url = new URL(sectionPath(book.id, citation, 'original'), 'https://example.invalid');
    const saved = {sectionId: second.id, layer: 'original' as const, anchor: {block: 'old', fraction: .8, offset: 0}, updatedAt: 1000};
    const visit = resolveReadingVisit(index, saved, second.id, url.searchParams);
    assert.equal(visit.section, second);
    assert.equal(visit.layer, 'original');
    assert.equal(visit.anchor, secondOriginal.blocks[0].id);
    assert.equal(visit.page, undefined);
    assert.equal(visit.restore, null);
  });

  test('Ask retains the whole-document paragraph anchor across hard-cut virtual pages', async () => {
    const text = 'a'.repeat(MAX_PAGE_CHARS * 2 + 20);
    const source = splitTextSource(text, 'md');
    const document = await parseReaderDocument(new File([text], 'source.md'));
    const book = bookFor(document, source, 'md');
    const targets = await textCitationTargets(book, source.pages);
    assert.ok(source.pageCount > 2);
    for (const {page} of source.pages) assert.deepEqual(targets.get(page), {
      sectionId: book.sections[0].id, anchor: document.sections[0].blocks[0].id,
    });
  });

  test('Ask maps a native LaTeX original from its stored Markdown page index', async () => {
    const text = '\\chapter{First}\nFirst chapter.\n\\chapter{Second}\nSecond chapter.';
    const source = splitTextSource(text, 'tex');
    const document = await parseReaderDocument(new File([text], 'source.tex'));
    const book = {...bookFor(document, source, 'tex'), nativeOriginal: document};
    const targets = await textCitationTargets(book, [
      {page: 1, body: '# First\n\nFirst chapter.'}, {page: 2, body: '# Second\n\nSecond chapter.'},
    ]);
    const second = book.sections.find(section => section.title === 'Second')!;
    const original = document.sections.find(section => section.title === 'Second')!;
    assert.deepEqual(targets.get(2), {sectionId: second.id, anchor: original.blocks[0].id});
  });
}
