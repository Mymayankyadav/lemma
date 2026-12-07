// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { attachedChatUrl, bookKind, defaultPath, libraryBooks, originalSectionAnchor, preparationStamp, scannedPageCount, SCANNED_STRUCTURE_ANCHOR, uploadKind, uploadProblem, type LibrarySource } from '../../../src/features/reader/library/model';
import { documentPages, indexedMarkdown, indexedText, pdfStructure, readerSectionId, reconcilePdfSections, reconcileTextSections, structureRows, texPreamble } from '../../../src/features/reader/library/structure';
import { parseReaderDocument, parseReaderPdf } from '../../../src/reader/doc';
import { splitTextSource } from '../../../src/pdf/text-source';
import { sourceHash } from '../../../supabase/functions/reader-import/source';

const path = { id: 'p', slug: 'analysis', title: 'Analysis' };
const source = (id: string, filename: string, title = id): LibrarySource => ({
  id, path, projectId: path.id, title, short: id, filename, status: 'ready',
  hasText: true, pageCount: 20, outline: [], createdAt: '2026-01-01T00:00:00Z',
});

describe('Library model', () => {
  it('uses physical Reader bounds for rendered text Sources while retaining native PDF counts', () => {
    const legacy = { ...source('rendered', 'notes.tex'), pageCount: 2 };
    const pdf = { ...source('digital', 'notes.pdf'), pageCount: 20 };
    const { books } = libraryBooks({ sources: [legacy, pdf], layers: [], progress: [], positions: [],
      sections: [legacy, pdf].map(book => ({ id: book.id + '-chapter', sourceId: book.id, parentId: null,
        ord: 0, kind: 'chapter', title: 'Probability', pageFrom: 1, pageTo: 1 })) });
    expect(books.find(book => book.source.id === legacy.id)?.pageCount).toBe(1);
    expect(books.find(book => book.source.id === legacy.id)?.source.pageCount).toBe(2);
    expect(books.find(book => book.source.id === pdf.id)?.pageCount).toBe(20);
  });
  it('retains a confirmed PDF count separately from its editable Source index and later outline edits', () => {
    const pdf = { ...source('attached', 'notes.pdf'), pageCount: 2 };
    const anchor = `lemma:prepared:0:10000000-0000-4000-8000-000000000001:${'a'.repeat(64)}:pdf-pages:1:${SCANNED_STRUCTURE_ANCHOR}:section:1:chapter`;
    const data = { sources: [pdf], sections: [], layers: [], progress: [], positions: [],
      preparationAnchors: [{ sourceId: pdf.id, anchor }] };
    expect(libraryBooks(data).books[0]).toMatchObject({ pageCount: 1, source: { pageCount: 2 } });
    expect(preparationStamp([anchor])?.physicalPageCount).toBe(1);
    expect(originalSectionAnchor(anchor)).toBe(`${SCANNED_STRUCTURE_ANCHOR}:section:1:chapter`);
    expect(scannedPageCount([anchor])).toBe(1);
  });
  it.each([
    ['2026-12-05T12:00:00+00:00', '2026-12-05T12:00:00.123456+00:00'],
    ['2026-12-05T12:00:00.123455+00:00', '2026-12-05T12:00:00.123456+00:00'],
    ['2026-12-05T17:30:00+05:30', '2026-12-05T12:00:00.000001Z'],
  ])('orders optional fractional seconds and time zones chronologically: %s', (older, newer) => {
    const sources = ['A', 'B', 'C', 'D'].map(id => source(id, `${id}.pdf`));
    const dates = [older, newer, '2026-12-05T13:00:00Z', '2026-12-05T14:00:00Z'];
    const empty = { sources, sections: [], layers: [] };
    const positions = sources.map(({ id }, index) => ({ sourceId: id, layer: 'original' as const, readAt: dates[index] }));
    expect(libraryBooks({ ...empty, positions, progress: [] }).recent.map(book => book.source.id)).toEqual(['D', 'C', 'B']);
    const progress = sources.flatMap(({ id }, index) => [
      { sourceId: id, sectionId: `${id}-old`, layer: 'original' as const, state: 'done' as const, readAt: older },
      { sourceId: id, sectionId: `${id}-new`, layer: 'explained' as const, state: 'done' as const, readAt: dates[index] },
    ]);
    const withProgress = libraryBooks({ ...empty, positions: [positions[0]], progress });
    expect(withProgress.recent.map(book => book.source.id)).toEqual(['D', 'C', 'B']);
    expect(withProgress.books.find(book => book.source.id === 'B')?.lastRead).toBe(newer);
  });

  it('keeps scan counts and selects the latest persisted preparation fingerprint', () => {
    const first = `lemma:prepared:0:10000000-0000-4000-8000-000000000001:${'a'.repeat(64)}:${SCANNED_STRUCTURE_ANCHOR}:section:1:first`;
    const second = `lemma:prepared:73:10000000-0000-4000-8000-000000000002:${'b'.repeat(64)}:${SCANNED_STRUCTURE_ANCHOR}:section:2:second`;
    expect(scannedPageCount([second, first])).toBe(3);
    expect(originalSectionAnchor(first)).toBe(`${SCANNED_STRUCTURE_ANCHOR}:section:1:first`);
    expect(preparationStamp([second, first])).toEqual({ baseVersion: 73,
      operationId: '10000000-0000-4000-8000-000000000002', fingerprint: 'b'.repeat(64) });
    expect(preparationStamp(['ordinary-anchor', null])).toBeNull();
  });

  it('keeps a deeply nested saved outline in order without blocking other books', () => {
    const id = (index: number) => `30000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    const sections = Array.from({ length: 10_000 }, (_, index) => ({
      id: id(index), sourceId: 'deep', parentId: index ? id(index - 1) : null, ord: 0,
      kind: index === 0 ? 'chapter' : 'section', title: `Section ${index + 1}`,
    }));
    const { books } = libraryBooks({ sources: [source('deep', 'deep.pdf'), source('other', 'other.md')],
      sections: [...sections].reverse(), layers: [], positions: [], progress: [],
    });
    expect(books).toHaveLength(2);
    expect(books[0].sections.map(section => section.id)).toEqual(sections.map(section => section.id));
    expect(books[0].preparation).toEqual({ total: 1, explained: 0, crash: 0, next: 1 });
    expect(books[1].source.id).toBe('other');
  });

  it('matches duplicate text headings by their unchanged bodies without transferring an old identity to a new heading', async () => {
    const make = async (body: string) => structureRows(await parseReaderDocument(new File([body], 'book.md')), 'book');
    const saved = await make('# Details\n\nFirst subject.\n\n# Details\n\nSecond subject.');
    const next = await make('# Details\n\nNew subject.\n\n# Details\n\nSecond subject.');
    await reconcileTextSections(next, saved, 'book', 7, 'markdown');
    expect(next[1].id).toBe(saved[1].id);
    expect(saved.map(row => row.id)).not.toContain(next[0].id);
    const identical = await make('# Details\n\nSame subject.\n\n# Details\n\nSame subject.');
    const inserted = await make('# Details\n\nSame subject.\n\n# Details\n\nSame subject.\n\n# Details\n\nSame subject.');
    await reconcileTextSections(inserted, identical, 'book', 8, 'markdown');
    expect(inserted.every(row => !identical.some(previous => previous.id === row.id))).toBe(true);
  });

  it('keeps matching nested text identities and deletion gaps', async () => {
    const body = '# First\n\n## Details\n\nFirst subject.\n\n# Middle\n\nRemoved subject.\n\n# Last\n\n## Details\n\nLast subject.';
    const make = async (value: string) => structureRows(await parseReaderDocument(new File([value], 'book.md')), 'book');
    const saved = await make(body);
    const next = await make(body.replace('# Middle\n\nRemoved subject.\n\n', ''));
    await reconcileTextSections(next, saved, 'book', 9, 'markdown');
    for (const row of next) {
      const old = saved.find(previous => previous.id === row.id)!;
      expect(old).toBeDefined();
      expect(row.parent_id).toBe(old.parent_id);
      expect(row.ord).toBe(old.ord);
      expect(row.body).toBe(old.body);
    }
    expect(next.filter(row => row.title === 'Details').map(row => row.id)).toHaveLength(2);
  });

  it('keeps authored TeX section and theorem labels through generated-number changes, including legacy theorem anchors', async () => {
    const body = String.raw`\section{Foundations}\label{sec:foundations}\begin{result}\label{thm:finite}A finite set is finite.\end{result}\section{Applications}\label{sec:applications}Discrete variables.`;
    const preamble = String.raw`\documentclass{article}\newtheorem{result}{Theorem}\begin{document}`;
    const make = async (value: string) => structureRows(await parseReaderDocument(new File([preamble + value + String.raw`\end{document}`], 'book.tex')), 'book');
    const saved = await make(body);
    const theorem = saved.find(row => row.kind === 'theorem')!;
    expect(theorem.anchor).toBe('thm:finite');
    theorem.anchor = 'block-2';
    const next = await make(String.raw`\section{Preface}\label{sec:preface}\begin{result}An earlier result.\end{result}` + body);
    await reconcileTextSections(next, saved, 'book', 10, 'latex');
    expect(next.find(row => row.title === 'Foundations')!.id).toBe(saved.find(row => row.title === 'Foundations')!.id);
    expect(next.find(row => row.anchor === 'thm:finite')).toMatchObject({ id: theorem.id, label: '2' });
    expect(next.find(row => row.title === 'Applications')!.id).toBe(saved.find(row => row.title === 'Applications')!.id);
  });

  it('lists every source and picks the three last read, independently of creation order', () => {
    const sources = [source('A', 'paper.pdf'), source('B', 'arXiv 2411.04120.tar.gz'), source('C', 'notes.md'),
      source('D', 'book.epub'), source('E', '')];
    const model = libraryBooks({ sources, sections: [], layers: [], progress: [], positions: [
      { sourceId: 'A', layer: 'original', readAt: '2026-01-04T10:00:00Z' },
      { sourceId: 'B', layer: 'explained', readAt: '2026-01-02T10:00:00Z' },
      { sourceId: 'D', layer: 'crash', readAt: '2026-01-05T10:00:00Z' },
      { sourceId: 'E', layer: 'original', readAt: '2026-01-01T10:00:00Z' },
    ] });
    expect(model.books.map(book => book.kind)).toEqual(['pdf', 'arxiv', 'markdown', 'epub', 'transcription']);
    expect(model.recent.map(book => book.source.id)).toEqual(['D', 'A', 'B']);
    expect(model.books[0].pageCount).toBe(20);
    expect(model.books[1].pageCount).toBe(20);
    expect(model.books[2].lastRead).toBeNull();
  });

  it('tracks chapter preparation with fresh Claude layers and the current reading layer', () => {
    const make = (id: string, kind: string, ord: number, parentId: string | null = null) => ({
      id, parentId, kind, ord, sourceId: 'book', title: id,
    });
    const [book] = libraryBooks({ sources: [source('book', 'book.tex')],
      sections: [make('c2', 'chapter', 1), make('s1', 'section', 0, 'c1'), make('c1', 'chapter', 0), make('t', 'theorem', 0, 's1')],
      layers: [
        { sectionId: 's1', layer: 'explained', author: 'claude', stale: false },
        { sectionId: 'c1', layer: 'crash', author: 'claude', stale: false },
        { sectionId: 'c2', layer: 'explained', author: 'claude', stale: true },
        { sectionId: 'c2', layer: 'crash', author: 'owner', stale: false },
      ],
      progress: [{ sectionId: 's1', layer: 'explained', state: 'skimmed' }, { sectionId: 'c2', layer: 'original', state: 'done' }],
      positions: [{ sourceId: 'book', layer: 'explained', readAt: '2026-01-04T10:00:00Z' }],
    }).books;
    expect(book.chapters.map(chapter => chapter.id)).toEqual(['c1', 'c2']);
    expect(book.theoremCount).toBe(1);
    expect(book.progress).toBe(33);
    expect(book.preparation).toEqual({ total: 2, explained: 1, crash: 1, next: 2 });
    expect([...book.written]).toEqual(['original', 'crash', 'explained']);
  });

  it('uses the latest progress layer when a book has no saved position', () => {
    const readAt = '2026-01-04T10:00:00Z';
    const { books: [book], recent } = libraryBooks({ sources: [source('book', 'book.pdf')],
      sections: ['first', 'second'].map((id, ord) => ({ id, sourceId: 'book', parentId: null, ord, kind: 'section', title: id })),
      positions: [], layers: [], progress: [
        { sectionId: 'first', layer: 'original', state: 'done', readAt: '2026-01-01T10:00:00Z' },
        { sectionId: 'first', layer: 'explained', state: 'done' },
        { sectionId: 'second', layer: 'explained', state: 'skimmed', readAt },
        { sectionId: 'second', layer: 'crash', state: 'skipped' },
      ],
    });
    expect(book.progress).toBe(100);
    expect(book.lastRead).toBe(readAt);
    expect(recent).toEqual([book]);
  });

  it.each(['skipped', 'unread'])('keeps a previous read in Continue after its current progress becomes %s', state => {
    const readAt = '2026-12-05T10:00:00Z';
    const { books: [book], recent } = libraryBooks({ sources: [source('book', 'book.pdf')],
      sections: [{ id: 'first', sourceId: 'book', parentId: null, ord: 0, kind: 'section', title: 'First' }],
      positions: [], layers: [], progress: [{ sectionId: 'first', layer: 'original', state, readAt }],
    });
    expect(book.lastRead).toBe(readAt);
    expect(book.progress).toBe(0);
    expect(recent).toEqual([book]);
  });

  it('keeps retired-section reading history for Continue while counting only active progress', () => {
    const readAt = '2026-12-05T10:00:00Z';
    const { books, recent } = libraryBooks({ sources: [source('book', 'book.pdf'), source('older', 'older.pdf')],
      sections: ['first', 'second'].map((id, ord) => ({ id, sourceId: 'book', parentId: null, ord, kind: 'section', title: id })),
      positions: [{ sourceId: 'older', layer: 'original', readAt: '2026-12-04T10:00:00Z' }], layers: [], progress: [
        { sourceId: 'book', sectionId: 'first', layer: 'explained', state: 'done', readAt: '2026-12-03T10:00:00Z' },
        { sourceId: 'book', sectionId: 'retired', layer: 'explained', state: 'done', readAt },
      ],
    });
    expect(books[0].lastRead).toBe(readAt);
    expect(books[0].progress).toBe(50);
    expect(recent.map(book => book.source.id)).toEqual(['book', 'older']);
  });

  it('chooses the last available Path and validates files before parsing', () => {
    const alternate = { id: 'q', slug: 'logic', title: 'Logic' };
    expect(defaultPath([path, alternate], 'q')).toBe('q');
    expect(defaultPath([path, alternate], 'deleted')).toBe('p');
    expect(defaultPath([], 'q')).toBe('');
    expect(uploadKind({ name: 'archive.TAR.GZ', type: '' })).toBe('latex');
    expect(uploadKind({ name: 'book.pdf', type: 'application/octet-stream' })).toBe('pdf');
    expect(bookKind({ ...source('scan', 'scan'), storedName: 'source-id.pdf' })).toBe('pdf');
    expect(uploadKind({ name: 'notes.markdown', type: 'text/plain' })).toBe('markdown');
    expect(uploadProblem({ name: 'book.epub', type: '', size: 50 * 1024 * 1024 })).toBeNull();
    expect(uploadProblem({ name: 'book.epub', type: '', size: 50 * 1024 * 1024 + 1 })).toContain('50 MB');
    expect(uploadProblem({ name: 'book.epub', type: '', size: 0 })).toContain('empty');
  });

  it('only opens an attached Claude conversation', () => {
    expect(attachedChatUrl('https://claude.ai/chat/abc-123')).toBe('https://claude.ai/chat/abc-123');
    expect(attachedChatUrl('https://claude.ai.evil.test/chat/abc-123')).toBeNull();
    expect(attachedChatUrl('https://claude.ai/new?q=chat')).toBeNull();
  });

  it('adds section-level scan counts and still recognizes a legacy whole-book count', () => {
    const marker = SCANNED_STRUCTURE_ANCHOR;
    expect(scannedPageCount([`${marker}:section:2:chapter-1`, `${marker}:section:1:chapter-2`, null])).toBe(3);
    expect(scannedPageCount([`${marker}:3`, `${marker}:3`])).toBe(3);
    expect(scannedPageCount([`${marker}:section:0:chapter-1`])).toBe(0);
    expect(scannedPageCount([marker])).toBe(0);
    expect(scannedPageCount(['ordinary-section'])).toBeNull();
  });
});

describe('Reader document to a structure replace', () => {
  it('keeps PDF theorem children attached when their chapter title is corrected', async () => {
    const make = async (title: string) => structureRows(await parseReaderPdf({ pageCount: 1, hasText: true, outline: [],
      pages: [{ page: 1, label: '1', body: `Chapter 1 ${title}\n\nTheorem 1.1 (Finite): A finite set is finite.` }] }), 'pdf-parent');
    const before = await make('Fundations'), after = await make('Foundations');
    expect(before.some(row => row.kind === 'theorem')).toBe(true);
    await reconcilePdfSections(after, before, 'pdf-parent', 7);
    expect(after.map(row => [row.id, row.parent_id])).toEqual(before.map(row => [row.id, row.parent_id]));
    expect(after[0].title).toBe('Foundations');
  });

  it('does not transfer PDF reading identities when an identical same-page heading cohort grows', async () => {
    const make = async (count: number) => structureRows(await parseReaderPdf({ pageCount: 1, hasText: false,
      pages: [{ page: 1, label: '1', body: '' }],
      outline: Array.from({ length: count }, () => ({ page: 1, title: 'Details', level: 0 })) }), 'ambiguous-pdf');
    const before = await make(2), after = await make(3);
    expect(before).toHaveLength(2); expect(after).toHaveLength(3);
    await reconcilePdfSections(after, before, 'ambiguous-pdf', 9);
    expect(after.every(row => !before.some(previous => previous.id === row.id))).toBe(true);
    expect(new Set(after.map(row => row.id)).size).toBe(3);
  });

  it.each([
    '% An example: \\begin{document}\n',
    String.raw`\newcommand{\example}{\begin{document}}` + '\n',
    String.raw`\verb|\begin{document}|` + '\n',
    String.raw`\begin{verbatim}\begin{document}\end{verbatim}` + '\n',
  ])('recovers the TeX preamble past an example document marker: %s', prefix => {
    const setup = String.raw`\documentclass{article}\newtheorem{result}{Theorem}\begin {document}`;
    const preamble = texPreamble(prefix + setup + String.raw`\section{Body}Text.\end{document}`);
    expect(preamble).toContain(setup);
    expect(preamble).not.toContain(String.raw`\section{Body}`);
  });

  it('converts every level of a valid 5,000-level PDF outline without recursion', async () => {
    const document = await parseReaderPdf({ pageCount: 1, hasText: true, pages: [{ page: 1, label: '1', body: 'Complete text.' }],
      outline: Array.from({ length: 5_000 }, (_, level) => ({ title: `Bookmark ${level}`, page: 1, level })) });
    expect(document.warnings).toEqual([]);
    const rows = await structureRows(document, 'deep-pdf');
    expect(rows).toHaveLength(5_000);
    expect(rows.at(-1)).toMatchObject({ title: 'Bookmark 4999', parent_id: rows[4_998].id });
    expect(documentPages(document).pageCount).toBe(5_000);
  });

  it.each([
    '# Foundations\n\n' + 'A'.repeat(8_000) + '# This is prose\n\nExample.',
    '# Foundations\n\n' + 'A'.repeat(8_000) + '\n\n## Another section\n\nExample.',
    '# Foundations\n\n' + 'A'.repeat(8_000) + '\n\n### Actual subject',
    '# Foundations\n\n' + 'A'.repeat(8_000) + '### This is prose\n\n' + 'B'.repeat(8_000) + '\n\n### Real heading',
    '# Foundations\n\n' + 'A'.repeat(8_000) + '\n\n### Real heading\n\n' + 'B'.repeat(8_000) + '### This is prose',
    '# Foundations\n\n' + 'A'.repeat(7_999) + '𝑥# This is prose',
    '# Foundations\n\n```text\n' + 'A'.repeat(10_000) + '\n```',
  ])('reconstructs indexed Markdown without changing its confirmed bytes %#', async body => {
    const indexed = { ...splitTextSource(body, 'md'), transcribedPages: [] as number[] };
    expect(await indexedMarkdown(indexed, await sourceHash(new Blob([body])))).toBe(body);
  });

  it('repairs only a proved false heading when original Markdown bytes are unavailable', async () => {
    const body = '# Foundations\n\n' + 'A'.repeat(8_000) + '# This is prose\n\n' + 'B'.repeat(8_000) + '\n\n### Actual subject';
    const indexed = { ...splitTextSource(body, 'md'), transcribedPages: [] as number[] };
    const repaired = await indexedMarkdown(indexed);
    expect(repaired).toContain('A'.repeat(8_000) + '# This is prose');
    expect(repaired).toContain('B'.repeat(8_000) + '\n\n### Actual subject');
    indexed.transcribedPages.push(2);
    expect(await indexedMarkdown(indexed)).toContain('A'.repeat(8_000) + '\n\n# This is prose');
  });

  it.each(['\r\n', '\r'])('recovers a hard Markdown cut using the original %j line-ending checksum', async ending => {
    const body = ('# Foundations\n\n' + 'A'.repeat(8_000) + '### This is prose\n\n' + 'B'.repeat(8_000) + '\n\n### Real heading\n').replaceAll('\n', ending);
    const indexed = { ...splitTextSource(body, 'md'), transcribedPages: [] };
    expect(await indexedMarkdown(indexed, await sourceHash(new Blob([body])))).toBe(body);
  });

  it.each([
    ['\\subsection{Sets}', 3],
    ['\\subsection{Nested {Sets}}', 18],
    ['\\subsection[Short]{Sets}', 15],
    ['\\begin{theorem}Every set is a set.\\end{theorem}', 4],
  ] as const)('recovers a TeX cut inside %s after the legacy index discards its preamble', async (command, cut) => {
    const body = '\\section{Foundations}\n\n' + 'A'.repeat(8_000 - cut) + command + '\n\nA proof.';
    const original = '\\documentclass{article}\\begin{document}\n' + body + '\n\\end{document}';
    const indexed = { ...splitTextSource(original, 'tex'), transcribedPages: [] };
    expect(await indexedText(indexed, await sourceHash(new Blob([original])), 'tex')).toBe(body);
  });

  it('preserves real TeX paragraph boundaries and saved transcription boundaries', async () => {
    const body = '\\section{Foundations}\n\n' + 'A'.repeat(8_000) + '\n\n\\subsection{Sets}';
    expect(await indexedText({ ...splitTextSource(body, 'tex'), transcribedPages: [] }, null, 'tex')).toBe(body);
    const cut = '\\section{Foundations}\n\n' + 'A'.repeat(7_997) + '\\subsection{Sets}';
    const indexed = { ...splitTextSource(cut, 'tex'), transcribedPages: [2] };
    expect(await indexedText(indexed, null, 'tex')).toContain('\\su\n\nbsection{Sets}');
  });

  it('uses stable UUIDs and preserves hierarchy, theorem anchors and Markdown with TeX', async () => {
    const tex = String.raw`\documentclass{book}\newtheorem{theorem}{Theorem}\begin{document}
    \chapter{Sets}\section{Union}\begin{theorem}[Idempotence] $S\cup S=S$ \end{theorem}\end{document}`;
    const document = await parseReaderDocument(new File([tex], 'sets.tex'));
    const rows = await structureRows(document, 'source-A');
    const [chapter, section, theorem] = rows;
    expect(rows.map(row => row.kind)).toEqual(['chapter', 'section', 'theorem']);
    expect(section.parent_id).toBe(chapter.id);
    expect(theorem.parent_id).toBe(section.id);
    expect(theorem.title).toContain('Idempotence');
    expect(theorem.body).toContain(String.raw`$S\cup S=S$`);
    expect(chapter.id).toBe(await readerSectionId('source-A', document.sections[0].id));
    expect((await structureRows(document, 'source-B'))[0].id).not.toBe(chapter.id);
  });

  it('keeps original pages of a PDF with no selectable text available on first open', async () => {
    const scan = { pageCount: 2, outline: [], hasText: false, pages: [
      { page: 1, label: '1', body: '' }, { page: 2, label: '2', body: '' },
    ] };
    const document = await pdfStructure(scan);
    const [section] = await structureRows(document!, 'scan');
    expect(section).toMatchObject({ title: 'Original pages', page_from: 1, page_to: 2, body: '' });
    expect(await pdfStructure({ ...scan, pages: [], pageCount: 0 })).toBeNull();
  });
});
