import {expect, it} from 'vitest';
import type {ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {sectionPath} from '../../../src/features/reader/shared/readingModel';
import {searchPdfDocument, searchPdfLabels} from '../../../src/features/reader/tools/pdfSearch';
import {isPdfDeclarationLabelQuery, localSearchLabels, rankedSearchHits} from '../../../src/features/reader/tools/search';
import {DocumentBuilder} from '../../../src/reader/doc/document';
import {buildPdf} from '../../../src/reader/doc/pdf';
import {bookReferences, indexedSectionBlocks, indexOriginal} from '../../../src/features/reader/shared/documentModel';
import {findReaderSearchMatch} from '../../../src/features/reader/tools/ReaderSearchHighlight';
import {readingFindHits} from '../../../src/features/reader/tools/originalSearch';
import {mergeOriginalOccurrences} from '../../../src/features/reader/tools/findOccurrences';

const book: ReaderBook = {id: 'book', title: 'Topology', returnTo: '/projects', pdf: true,
  structureVersion: 1, pageCount: 1, position: null, progress: [], sections: [
    {id: 'compactness', title: 'Compactness', kind: 'section', parentId: null, ord: 1,
      pageFrom: 2, pageTo: 3, minutes: {}},
  ]};
type Item = {str: string; hasEOL?: boolean} | {type: string; id?: string};
function fixture(pages: Item[][], readText?: (page: number) => Promise<{items: Item[]}>) {
  const state = {read: [] as number[], cleaned: [] as number[], destroyed: 0};
  const task = {promise: Promise.resolve({numPages: pages.length, getPage: async (number: number) => {
    state.read.push(number);
    return {getTextContent: () => readText ? readText(number) : Promise.resolve({items: pages[number - 1]}),
      cleanup: () => {state.cleaned.push(number);}};
  }}), destroy: async () => {state.destroyed++;}} as unknown as Parameters<typeof searchPdfDocument>[2];
  return {state, task};
}
const noop = () => {};

it('counts and selects distinct repeated native PDF occurrences before the page mounts', async () => {
  const text = 'Every open cover has a subcover. Every open cover is considered.';
  const {task} = fixture([[{str: 'First page.'}], [{str: text}]]);
  const hits = await searchPdfDocument(book, 'every open cover', task, new AbortController().signal, noop, true);
  expect(hits.map(hit => [hit.page, hit.occurrence])).toEqual([[2, 0], [2, 1]]);
  expect(new Set(hits.map(hit => hit.id)).size).toBe(2);
  const host = document.createElement('div');
  host.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><p>Transcribed text.</p></article>' +
    '<div class="reader-pdf-page"><div class="textLayer" aria-label="Selectable text for PDF page 2"><span></span></div></div>';
  host.querySelector('span')!.textContent = text;
  const first = findReaderSearchMatch(host, {hit: hits[0], query: 'every open cover'}, undefined, true)!;
  const second = findReaderSearchMatch(host, {hit: hits[1], query: 'every open cover'}, undefined, true)!;
  expect(first.element.classList.contains('textLayer')).toBe(true);
  expect(first.ranges[0].startOffset).toBe(0);
  expect(second.ranges[0].startOffset).toBe(text.lastIndexOf('Every open cover'));
});

it('counts each native Find match in reading order when a page mixes intact and split words', async () => {
  const items = [
    {str: 'Every com'}, {str: 'pact set can be covered.', hasEOL: true},
    {str: 'Every compact set has an open cover.', hasEOL: true},
    {str: 'Every com'}, {str: 'pact set has a finite subcover.'},
  ];
  const query = 'compact set';
  const {task} = fixture([[], items]);
  const hits = await searchPdfDocument(book, query, task, new AbortController().signal, noop, true);
  expect(hits.map(hit => [hit.page, hit.occurrence, hit.quote])).toEqual([
    [2, 0, query], [2, 1, query], [2, 2, query],
  ]);

  const host = document.createElement('div');
  host.innerHTML = '<div class="reader-pdf-page"><div class="textLayer" aria-label="Selectable text for PDF page 2"></div></div>';
  const layer = host.querySelector('.textLayer')!;
  for (const item of items) {
    const span = document.createElement('span');
    span.textContent = item.str;
    layer.append(span);
    if (item.hasEOL) layer.append(document.createElement('br'));
  }
  const runs = layer.querySelectorAll('span');
  for (const [i, [first, last]] of [[0, 1], [2, 2], [3, 4]].entries()) {
    const match = findReaderSearchMatch(host, {hit: hits[i], query}, undefined, true);
    expect(match?.ranges).toHaveLength(3);
    expect(match?.ranges[0].startContainer).toBe(runs[first].firstChild);
    expect(match?.ranges[0].endContainer).toBe(runs[last].firstChild);
    expect(match?.ranges[0].toString()).toBe(query);
  }
});

it('retains the Topology prose match when only its heading overlaps the native PDF matches', async () => {
  const {task} = fixture([
    [{str: 'Topology notes.'}],
    [{str: 'Compactness', hasEOL: true}, {str: 'A com-', hasEOL: true},
      {str: 'pact set admits a finite subcover of every open cover.'}],
    [{str: 'Continuity', hasEOL: true}, {str: 'A continuous image of a compact space is compact.'}],
  ]);
  const native = await searchPdfDocument(book, 'compact', task, new AbortController().signal, noop, true);
  const builder = new DocumentBuilder('pdf');
  buildPdf({pages: [{page: 2, label: '2', body: '2 Compactness\nA compact set admits a finite subcover.'},
    {page: 3, label: '3', body: 'The next page gives a proof.'}], pageCount: 3, outline: [], hasText: true}, builder);
  const text = readingFindHits(book, 'compactness', 'original',
    indexedSectionBlocks(indexOriginal(builder.document, book.sections), book.sections[0]), 'compact');
  expect(native.map(hit => [hit.page, hit.occurrence])).toEqual([[2, 0], [3, 0], [3, 1]]);
  expect(text).toHaveLength(2);
  const merged = mergeOriginalOccurrences(rankedSearchHits([...native, ...text]), 'compact');
  expect(merged).toHaveLength(4);
  expect(merged.filter(hit => hit.kind === 'page')).toEqual(native);
  const prose = merged.find(hit => hit.kind === 'section')!;
  expect(prose).toBeDefined();
  const host = document.createElement('div');
  host.innerHTML = '<article class="reader-section" data-reader-mark-layer="original"><p></p></article>';
  host.querySelector('p')!.dataset.readerAnchor = prose.anchor;
  host.querySelector('p')!.textContent = 'A compact set admits a finite subcover.';
  expect(findReaderSearchMatch(host, {hit: prose, query: 'compact'}, undefined, true)?.ranges[0].toString()).toBe('compact');
});

it('finds native-only PDF text on actual pages and deduplicates the saved-page hit', async () => {
  const {task, state} = fixture([
    [{str: 'Front matter.'}],
    [{str: 'A com-', hasEOL: true}, {type: 'beginMarkedContentProps', id: 'paragraph'},
      {str: 'pact set admits a finite subcover of', hasEOL: true}, {str: 'every open cover.'}],
    [{str: 'Appendix.'}],
  ]);
  const hits = await searchPdfDocument(book, 'subcover of every open cover', task, new AbortController().signal, noop);
  expect(hits.map(hit => [hit.id, hit.sectionId, hit.kind, hit.page, hit.quote]))
    .toEqual([['2', 'compactness', 'page', 2, 'subcover of\nevery open cover']]);
  expect(sectionPath(hits[0].bookId, hits[0], hits[0].layer)).toBe('/read/book/compactness?layer=original&page=2');
  expect(rankedSearchHits([{...hits[0], snippet: 'Saved transcription.', rank: 64}, ...hits,
    {...hits[0], bookId: 'another-book'}])).toEqual([...hits, {...hits[0], bookId: 'another-book'}]);
  expect(state.read).toEqual([1, 2, 3]);
  expect(state.cleaned).toEqual([1, 2, 3]);
  expect(state.destroyed).toBe(1);
});

it('routes native pages to the same narrowest section and fallback as SQL', async () => {
  const section = book.sections[0];
  const routed: ReaderBook = {...book, sections: [
    {...section, id: 'unranged', ord: 0, pageFrom: null, pageTo: null},
    {...section, id: 'wide', ord: 1, pageFrom: 2, pageTo: 5},
    {...section, id: 'earlier', ord: 4},
    {...section, id: 'z-later', ord: 5},
    {...section, id: 'a-later', ord: 5},
  ]};
  const {task} = fixture(Array.from({length: 6}, () => [{str: 'Every open cover.'}]));
  const hits = await searchPdfDocument(routed, 'every open cover', task, new AbortController().signal, noop);
  expect(hits.map(hit => [hit.page, hit.sectionId]))
    .toEqual([[1, 'wide'], [2, 'a-later'], [3, 'a-later'], [4, 'wide'], [5, 'wide'], [6, 'wide']]);
});

it('searches a word split across PDF text runs without joining words across lines', async () => {
  const {task} = fixture([[{str: 'A com'}, {str: 'pact set.', hasEOL: true}, {str: 'Every cover.'}]]);
  const hits = await searchPdfDocument(book, 'compact set', task, new AbortController().signal, noop);
  expect(hits[0].quote).toBe('compact set');
  const lines = fixture([[{str: 'in', hasEOL: true}, {str: 'to the proof'}]]);
  expect(await searchPdfDocument(book, 'into', lines.task, new AbortController().signal, noop)).toEqual([]);
});

it('ranks a native theorem declaration above earlier prose mentions without an ephemeral block anchor', async () => {
  const {task} = fixture([
    [{str: 'Theorem 3.2 is used again in Chapter 4.', hasEOL: true}],
    [{str: 'Theorem 3.2 (Compactness).', hasEOL: true}],
  ]);
  const hits = rankedSearchHits(await searchPdfDocument(book, 'Theorem 3.2', task, new AbortController().signal, noop));
  expect(hits.map(hit => [hit.kind, hit.page])).toEqual([['label', 2], ['page', 1]]);
  expect(hits[0].quote).toBe('Theorem 3.2 (Compactness).');
  expect(hits[0].anchor).toBeUndefined();
  expect(sectionPath(hits[0].bookId, hits[0], hits[0].layer)).toBe('/read/book/compactness?layer=original&page=2');
});

it('keeps inline theorem declarations while treating grammatical continuations as prose', async () => {
  const declarations = ['Theorem 3.2', 'Theorem 3.2 (Compactness)',
    'Theorem 3.2. Every compact space has a finite subcover.', 'Theorem 3.2: Every compact space has a finite subcover.',
    'Theorem 3.2:Every compact space has a finite subcover.',
    'Theorem 3.2 — Every compact space has a finite subcover.', 'Theorem 3.2 Every compact space has a finite subcover.'];
  const prose = ['Theorem 3.2 implies the following fact.', 'Theorem 3.2, cited earlier, applies here.',
    "Theorem 3.2's converse fails.", 'Theorem 3.2 (see below) follows from this argument.', 'Theorem 3.2–3.4 are used here.'];
  for (const line of [...declarations, ...prose]) {
    const {task} = fixture([[{str: line, hasEOL: true}]]);
    const [hit] = await searchPdfDocument(book, 'Theorem 3.2', task, new AbortController().signal, noop);
    expect(hit.kind).toBe(declarations.includes(line) ? 'label' : 'page');
  }
});

it('finds an OCR-only declaration after an earlier prose mention', async () => {
  const pages = [
    {page: 1, label: '1', body: 'Theorem 3.2 follows from the next argument.'},
    {page: 2, label: '2', body: 'Theorem 3.2 (Compactness).'},
  ];
  const builder = new DocumentBuilder('pdf');
  buildPdf({pages, pageCount: 2, outline: [], hasText: false}, builder);
  const scanned = {...book, sections: [{...book.sections[0], anchor: builder.document.sections[0].id}]};
  const indexed = indexOriginal(builder.document, scanned.sections);
  const references = bookReferences(scanned.sections, indexed);
  const first = references.names.get('Theorem 3.2');
  expect(indexed.originals.get('compactness')?.blocks.find(block => block.id === first?.anchor)?.page).toBe(2);
  const content = {references, original: {blocks: indexed.originals.get('compactness')?.blocks ?? [],
    macros: {}, assets: {}, figures: new Map(), unplacedFigures: []}};
  expect(localSearchLabels(scanned, 'compactness', content, 'Theorem 3.2')).toEqual([]);
  const {task} = fixture([[], []]);
  const hits = rankedSearchHits([...localSearchLabels(scanned, 'compactness', content, 'Theorem 3.2'),
    ...searchPdfLabels(scanned, 'Theorem 3.2', pages),
    ...await searchPdfDocument(scanned, 'Theorem 3.2', task, new AbortController().signal, noop)]);
  expect(hits.map(hit => [hit.kind, hit.page, hit.anchor])).toEqual([['label', 2, undefined]]);
  expect(hits[0].quote).toBe('Theorem 3.2 (Compactness).');
});

it('uses the PDF parser for native equation and figure label aliases while keeping prose as text', async () => {
  for (const query of ['(4.12)', 'Eq. 4.12', 'Figure 2.3', 'Fig. 2.3']) {
    const {task} = fixture([
      [{str: 'See (4.12) and Figure 2.3 for the proof.', hasEOL: true}],
      [{str: 'x + y = 1 (4.12)', hasEOL: true}, {str: 'Figure 2.3. The boundary curve.', hasEOL: true}],
    ]);
    const hits = rankedSearchHits(await searchPdfDocument(book, query, task, new AbortController().signal, noop));
    expect(hits[0].kind).toBe('label');
    expect(hits[0].page).toBe(2);
    expect(hits[0].quote).toBe(query.includes('4.12') ? 'x + y = 1 (4.12)' : 'Figure 2.3. The boundary curve.');
    expect(hits.filter(hit => hit.kind === 'label')).toHaveLength(1);
  }
});

it('ranks a native equation above an earlier sentence containing algebra and its number', async () => {
  for (const query of ['(4.12)', 'Equation 4.12', 'Eq. 4.12']) {
    const {task} = fixture([
      [{str: 'With x = 1, we obtain (4.12)', hasEOL: true}],
      [{str: 'x^2 + y^2 = 1   (4.12)', hasEOL: true}],
    ]);
    const hits = rankedSearchHits(await searchPdfDocument(book, query, task, new AbortController().signal, noop));
    expect(hits.filter(hit => hit.kind === 'label').map(hit => [hit.page, hit.quote]))
      .toEqual([[2, 'x^2 + y^2 = 1   (4.12)']]);
  }
  for (const text of ['Re(z) = 1', 'Area = pi r^2', 'sin x = 0', 'lim x = 1']) {
    const {task} = fixture([[{str: text + ' (4.12)', hasEOL: true}]]);
    expect((await searchPdfDocument(book, '(4.12)', task, new AbortController().signal, noop))[0].kind).toBe('label');
  }
});

it('verifies OCR equation aliases instead of the parser’s first algebraic prose reference', () => {
  const pages = [{page: 1, label: '1', body: 'With x = 1, we obtain (4.12)'},
    {page: 2, label: '2', body: 'x^2 + y^2 = 1   (4.12)'}];
  const builder = new DocumentBuilder('pdf');
  buildPdf({pages, pageCount: 2, outline: [], hasText: false}, builder);
  const scanned = {...book, sections: [{...book.sections[0], anchor: builder.document.sections[0].id}]};
  const indexed = indexOriginal(builder.document, scanned.sections);
  const references = bookReferences(scanned.sections, indexed);
  const first = references.names.get('(4.12)');
  expect(indexed.originals.get('compactness')?.blocks.find(block => block.id === first?.anchor)?.page).toBe(1);
  const content = {references, original: {blocks: indexed.originals.get('compactness')?.blocks ?? [],
    macros: {}, assets: {}, figures: new Map(), unplacedFigures: []}};
  for (const query of ['(4.12)', 'Equation 4.12', 'Eq. 4.12']) {
    expect(isPdfDeclarationLabelQuery(query)).toBe(true);
    expect(localSearchLabels(scanned, 'compactness', content, query)).toEqual([]);
    expect(searchPdfLabels(scanned, query, pages).map(hit => [hit.kind, hit.page, hit.quote]))
      .toEqual([['label', 2, 'x^2 + y^2 = 1   (4.12)']]);
  }
});

it('requires adjacent mathematics before promoting an equation number on its own PDF line', async () => {
  for (const declaration of ['x^2 + y^2 = 1 (4.12)', 'x^2 + y^2 = 1\n(4.12)', '(4.12)\nx^2 + y^2 = 1']) {
    const pages = [{page: 1, body: 'Recall the estimate from\n(4.12)'}, {page: 2, body: declaration}];
    for (const query of ['(4.12)', 'Eq. 4.12']) {
      expect(searchPdfLabels(book, query, pages).map(hit => [hit.page, hit.quote])).toEqual([[2, declaration]]);
      const native = fixture(pages.map(page => page.body.split('\n').map(str => ({str, hasEOL: true}))));
      const hits = rankedSearchHits(await searchPdfDocument(book, query, native.task, new AbortController().signal, noop));
      expect(hits[0].kind).toBe('label');
      expect(hits[0].page).toBe(2);
      expect(hits[0].quote).toBe(declaration);
      expect(hits.filter(hit => hit.kind === 'label')).toHaveLength(1);
    }
  }
  expect(searchPdfLabels(book, '(4.12)', [{page: 1, body: '(4.12)'}])).toEqual([]);
});

it('ranks native figure captions ahead of sentence-opening mentions and preserves panel captions', async () => {
  for (const query of ['Figure 2.3', 'Fig. 2.3', 'Fig 2.3']) {
    const {task} = fixture([
      [{str: 'Figure 2.3 shows how the boundary is oriented.', hasEOL: true}],
      [{str: 'Figure 2.3. The boundary curve.', hasEOL: true}],
    ]);
    const hits = rankedSearchHits(await searchPdfDocument(book, query, task, new AbortController().signal, noop));
    expect(hits[0].kind).toBe('label');
    expect(hits[0].page).toBe(2);
    if (query === 'Figure 2.3') expect(hits.filter(hit => hit.page === 1).map(hit => hit.kind)).toEqual(['page']);
  }
  for (const line of ['Figure 2.3', 'Fig. 2.3:the boundary.', 'Fig 2.3 The boundary.',
    'Figure 2.3 (a) The boundary. (b) Its orientation.', 'Fig. 2.3 (a): the boundary.']) {
    const {task} = fixture([[{str: line, hasEOL: true}]]);
    expect((await searchPdfDocument(book, 'Figure 2.3', task, new AbortController().signal, noop))[0].kind).toBe('label');
  }
  const shortened = fixture([[{str: 'Figure 2.3—The boundary.', hasEOL: true}]]);
  expect((await searchPdfDocument(book, 'Figure 2', shortened.task, new AbortController().signal, noop)).filter(hit => hit.kind === 'label')).toEqual([]);
});

it('finds OCR-only figure captions through each printed alias instead of the first prose reference', async () => {
  const pages = [{page: 1, label: '1', body: 'Figure 2.3 shows how the boundary is oriented.'},
    {page: 2, label: '2', body: 'Figure 2.3. The boundary curve.'}];
  const builder = new DocumentBuilder('pdf');
  buildPdf({pages, pageCount: 2, outline: [], hasText: false}, builder);
  const scanned = {...book, sections: [{...book.sections[0], anchor: builder.document.sections[0].id}]};
  const indexed = indexOriginal(builder.document, scanned.sections);
  const references = bookReferences(scanned.sections, indexed);
  const first = references.names.get('Figure 2.3');
  expect(indexed.originals.get('compactness')?.blocks.find(block => block.id === first?.anchor)?.page).toBe(2);
  const content = {references, original: {blocks: indexed.originals.get('compactness')?.blocks ?? [],
    macros: {}, assets: {}, figures: new Map(), unplacedFigures: []}};
  for (const query of ['Figure 2.3', 'Fig. 2.3', 'Fig 2.3']) {
    const {task} = fixture([[], []]);
    const local = localSearchLabels(scanned, 'compactness', content, query);
    expect(local).toEqual([]);
    const hits = rankedSearchHits([...local, ...searchPdfLabels(scanned, query, pages),
      ...await searchPdfDocument(scanned, query, task, new AbortController().signal, noop)]);
    expect(hits.map(hit => [hit.kind, hit.page])).toEqual([['label', 2]]);
  }
});

it('recognizes native label font fragments without joining separate physical lines into a declaration', async () => {
  const joined = fixture([[{str: 'Theo'}, {str: 'rem 3.2.', hasEOL: true}]]);
  expect((await searchPdfDocument(book, 'Theorem 3.2', joined.task, new AbortController().signal, noop))[0].kind).toBe('label');
  const separated = fixture([[{str: 'Theorem', hasEOL: true}, {str: '3.2 for the argument.', hasEOL: true}]]);
  expect((await searchPdfDocument(book, 'Theorem 3.2', separated.task, new AbortController().signal, noop))
    .filter(hit => hit.kind === 'label')).toEqual([]);
});

it('releases a cancelled PDF load even if the loading promise never settles', async () => {
  let destroyed = 0;
  const task: Parameters<typeof searchPdfDocument>[2] = {
    promise: new Promise(() => {}), destroy: async () => {destroyed++;},
  };
  const controller = new AbortController();
  const result = searchPdfDocument(book, 'cover', task, controller.signal, noop).catch(error => error);
  controller.abort();
  expect((await result).name).toBe('AbortError');
  expect(destroyed).toBe(1);
});

it('cleans an acquired page and stops the scan when its pending text read is cancelled', async () => {
  let entered!: () => void;
  const started = new Promise<void>(resolve => {entered = resolve;});
  const {task, state} = fixture([[{str: 'First'}], [{str: 'Second'}]], () => {
    entered();
    return new Promise(() => {});
  });
  const controller = new AbortController();
  const result = searchPdfDocument(book, 'cover', task, controller.signal, noop).catch(error => error);
  await started;
  controller.abort();
  expect((await result).name).toBe('AbortError');
  expect(state.read).toEqual([1]);
  expect(state.cleaned).toEqual([1]);
  expect(state.destroyed).toBe(1);
});

it('discards native matches and cleans up when the account changes during text extraction', async () => {
  let owner = 'first';
  const {task, state} = fixture([[{str: 'First'}], [{str: 'Second'}]], async () => {
    owner = 'second';
    return {items: [{str: 'Every open cover.'}]};
  });
  const result = await searchPdfDocument(book, 'cover', task, new AbortController().signal, () => {
    if (owner !== 'first') throw new Error('The signed-in account changed.');
  }).catch(error => error);
  expect(result.message).toBe('The signed-in account changed.');
  expect(state.read).toEqual([1]);
  expect(state.cleaned).toEqual([1]);
  expect(state.destroyed).toBe(1);
});
