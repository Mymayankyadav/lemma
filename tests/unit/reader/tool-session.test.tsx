import {act, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import type {ReaderMark} from '../../../src/data/reader';
import {indexSections, type ReaderBook} from '../../../src/features/reader/shared/readingModel';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import {useReaderMarks} from '../../../src/features/reader/tools/ReaderMarks';
import ReaderSearch from '../../../src/features/reader/tools/ReaderSearch';
import {pdfMarkEvidenceKey} from '../../../src/features/reader/tools/pdfMarkEvidence';
import type {ReaderSearchHit} from '../../../src/features/reader/tools/search';

const transport = vi.hoisted(() => ({listMarks: vi.fn(), saveMark: vi.fn(), page: vi.fn(), originals: vi.fn()}));
vi.mock('../../../src/features/reader/tools/markStore', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/features/reader/tools/markStore')>(),
  listBookMarks: transport.listMarks, saveReaderMark: transport.saveMark,
}));
vi.mock('../../../src/features/reader/tools/readerSearchApi', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/features/reader/tools/readerSearchApi')>(),
  readerSearchPage: transport.page, searchOriginalBooks: transport.originals,
}));

const book: ReaderBook = {id: 'b', title: 'Book', returnTo: '/projects', pdf: true, structureVersion: 1,
  pageCount: 3, position: null, progress: [], sections: [
    {id: 's', parentId: null, ord: 0, kind: 'section', title: 'Owner A private section', minutes: {}, pageFrom: 2, pageTo: 3},
  ]};
const content: SectionContent = {references: {names: new Map(), sections: new Map()}, original: {
  blocks: [], assets: {}, macros: {}, figures: new Map(), unplacedFigures: [],
}};

it('invalidates native evidence on a source-only revision and prevents a stale visit from following another owner', async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  publishAuth({id: 'owner-a'});
  const client = new QueryClient({defaultOptions: {queries: {retry: false, staleTime: Infinity}}});
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  const mark: ReaderMark = {id: 'm', source_id: 'b', section_id: 's', layer: 'original', kind: 'highlight',
    colour: 'blue', note: null, version: 1, anchor: {exact: 'A preserved quotation.', prefix: '', suffix: '', page: 2}};
  transport.listMarks.mockReset().mockResolvedValue([mark]);
  transport.saveMark.mockReset();
  client.setQueryData(['reader-marks', 'owner-a', 'b'], [mark]);
  const evidence = {documentId: 'pdf-a', pageCount: 3, pages: new Map([[2, 'Replaced page.'], [3, mark.anchor.exact]])};
  client.setQueryData(pdfMarkEvidenceKey(JSON.stringify(['owner-a', 'b', 1, 1])), evidence);
  let marks!: ReturnType<typeof useReaderMarks>;
  function Visit({version}: {version: number}) {
    const ref = useRef<HTMLDivElement>(null);
    marks = useReaderMarks({book, ownerId: 'owner-a', sourceVersion: version, index: indexSections(book.sections),
      root: ref, section: book.sections[0], layer: 'explained', content, loadSection: async () => content});
    return <div ref={ref}/>;
  }
  const render = (version: number) => act(async () => root.render(<QueryClientProvider client={client}>
    <MemoryRouter><Visit version={version}/></MemoryRouter>
  </QueryClientProvider>));
  try {
    await render(1);
    expect(marks.pageFor(mark)).toBe(3);
    await render(2);
    expect(marks.pageFor(mark)).toBe(2);
    expect(marks.statusFor(mark)).toBe('unverified');
    await act(async () => {publishAuth({id: 'owner-b'});});
    expect(marks.owner).toBeNull();
    expect(marks.rows).toEqual([]);
    await act(async () => {expect(await marks.create({layer: 'original', kind: 'bookmark', anchor: mark.anchor})).toBe(false);});
    expect(transport.saveMark).not.toHaveBeenCalled();
    expect(transport.listMarks.mock.calls.some(([owner]) => owner === 'owner-b')).toBe(false);
    expect(client.getQueryData(pdfMarkEvidenceKey(JSON.stringify(['owner-b', 'b', 1, 2])))).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    client.clear(); node.remove(); publishAuth(null);
  }
});

it('restarts source search for a new version and hides old-owner results without starting a new-owner scan', async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  publishAuth({id: 'owner-a'});
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const node = document.createElement('div'); document.body.append(node);
  const root = createRoot(node);
  const hit: ReaderSearchHit = {id: 'answer', bookId: 'b', bookTitle: 'Book', sectionId: 's',
    sectionTitle: 'Owner A private section', layer: 'explained', kind: 'answer', snippet: 'Owner A private match', rank: 40};
  const local = {...content, references: {names: new Map([['Theorem 3.2', {sectionId: 's', anchor: 'thm-a'}]]), sections: new Map()}};
  transport.page.mockReset().mockResolvedValue({hits: [hit], nextOffset: null});
  transport.originals.mockReset().mockResolvedValue(false);
  const render = (version: number) => act(async () => root.render(<QueryClientProvider client={client}>
    <ReaderSearch book={{...book, pdf: false}} ownerId="owner-a" sourceVersion={version}
      sectionId="s" content={local} onVisit={() => {}}/>
  </QueryClientProvider>));
  try {
    await render(1);
    const input = node.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Theorem 3.2');
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await act(async () => {node.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));});
    await vi.waitFor(async () => {
      await act(async () => {await new Promise(resolve => setTimeout(resolve, 0));});
      expect(node.textContent).toContain('Owner A private match');
    });
    expect(node.textContent).toContain('Jump to label');
    expect(transport.originals).toHaveBeenCalledTimes(1);
    const old = transport.originals.mock.calls[0];
    await render(2);
    expect(transport.originals).toHaveBeenCalledTimes(2);
    expect((old[4] as AbortSignal).aborted).toBe(true);
    await act(async () => {old[5]([{...hit, id: 'old-source', snippet: 'Obsolete A source'}]);});
    expect(node.textContent).not.toContain('Obsolete A source');
    await act(async () => {publishAuth({id: 'owner-b'});});
    expect(node.textContent).not.toContain('Owner A private match');
    expect(node.textContent).not.toContain('Owner A private section');
    expect(node.textContent).not.toContain('Jump to label');
    const latest = transport.originals.mock.calls[1];
    expect((latest[4] as AbortSignal).aborted).toBe(true);
    await act(async () => {latest[5]([{...hit, snippet: 'Late A callback'}]);});
    expect(node.textContent).not.toContain('Late A callback');
    expect(transport.page.mock.calls.some(([owner]) => owner === 'owner-b')).toBe(false);
    expect(transport.originals.mock.calls.some(([owner]) => owner === 'owner-b')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    client.clear(); node.remove(); publishAuth(null);
  }
});
