import {expect, it, vi} from 'vitest';
import {indexSections, type ReaderBook} from '../../../src/features/reader/shared/readingModel';
import {pdfMarkEvidenceKey} from '../../../src/features/reader/tools/pdfMarkEvidence';
import {usePdfMarkEvidence} from '../../../src/features/reader/tools/usePdfMarkEvidence';
import {quoteAnchor} from '../../../src/features/reader/tools/markAnchors';

const harness = vi.hoisted(() => ({cache: new Map<string, unknown>(), options: undefined as unknown, getDocument: vi.fn()}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: unknown) => {harness.options = options; return {};},
  useQueryClient: () => ({
    getQueryData: (key: readonly unknown[]) => harness.cache.get(JSON.stringify(key)),
    setQueryData: (key: readonly unknown[], value: unknown) => harness.cache.set(JSON.stringify(key), value),
  }),
}));
vi.mock('../../../src/features/reader/tools/markStore', () => ({marksOwner: () => 'owner'}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({getDocument: harness.getDocument, GlobalWorkerOptions: {workerSrc: ''}}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({default: 'worker'}));

it('does not let delayed old PDF metadata overwrite a replacement mounted during the request', async () => {
  harness.cache.clear();
  let metadata!: (value: unknown) => void, started!: () => void;
  const pdf = new Promise(resolve => {metadata = resolve;});
  const opening = new Promise<void>(resolve => {started = resolve;});
  const destroy = vi.fn(async () => {});
  harness.getDocument.mockImplementation(() => {started(); return {promise: pdf, destroy};});
  const book: ReaderBook = {id: 'b', title: 'Book', returnTo: '/projects', pdf: true, structureVersion: 1,
    pageCount: 1, position: null, progress: [], sections: [
      {id: 's', parentId: null, ord: 0, kind: 'section', title: 'Proof', minutes: {}, pageFrom: 1, pageTo: 1},
    ]};
  const documentKey = JSON.stringify(['owner', book.id, book.structureVersion]);
  usePdfMarkEvidence({owner: 'owner', book, index: indexSections(book.sections), documentKey,
    loadPdf: async () => 'https://example.invalid/a.pdf', marks: [
      {id: 'm', source_id: 'b', section_id: 's', layer: 'original', kind: 'highlight', colour: 'blue',
        note: null, version: 1, anchor: {exact: 'Saved quote', prefix: '', suffix: '', page: 1}},
    ]});
  const scan = (harness.options as {queryFn: (context: {signal: AbortSignal}) => Promise<unknown>})
    .queryFn({signal: new AbortController().signal});
  await opening;
  const replacement = {documentId: 'b', pageCount: 1, pages: new Map([[1, 'New source']])};
  const key = JSON.stringify(pdfMarkEvidenceKey(documentKey));
  harness.cache.set(key, replacement);
  metadata({numPages: 1, fingerprints: ['a', null], getPage: async () => ({
    getTextContent: async () => ({items: [{str: 'Old source', hasEOL: false}]}), cleanup: () => {},
  })});
  expect(await scan).toBe(replacement);
  expect(harness.cache.get(key)).toBe(replacement);
  expect(destroy).toHaveBeenCalledTimes(1);
});

it('continues the native scan when a cached saved-page copy has changed context', () => {
  const quote = 'Every compact metric space is complete.';
  const original = 'Consequences of the proof. ' + quote + ' This follows from sequential compactness.';
  const sidebar = 'Recall for the next chapter. ' + quote + ' The exercises give related examples.';
  const book: ReaderBook = {id: 'b', title: 'Book', returnTo: '/projects', pdf: true, structureVersion: 2,
    pageCount: 3, position: null, progress: [], sections: [
      {id: 's', parentId: null, ord: 0, kind: 'section', title: 'Proof', minutes: {}, pageFrom: 2, pageTo: 3},
    ]};
  const anchor = quoteAnchor(original, original.indexOf(quote), original.indexOf(quote) + quote.length, 2);
  const options = {owner: 'owner', book, index: indexSections(book.sections), documentKey: 'rewritten-pdf',
    loadPdf: async () => 'https://example.invalid/rewritten.pdf', marks: [
      {id: 'm', source_id: 'b', section_id: 's', layer: 'original' as const, kind: 'highlight' as const,
        colour: 'blue' as const, note: null, version: 1, anchor},
    ]};
  usePdfMarkEvidence({...options, evidence: {pageCount: 3, pages: new Map([[2, sidebar]])}});
  expect((harness.options as {enabled: boolean}).enabled).toBe(true);
  usePdfMarkEvidence({...options, evidence: {pageCount: 3, pages: new Map([[2, original]])}});
  expect((harness.options as {enabled: boolean}).enabled).toBe(false);
  usePdfMarkEvidence({...options, evidence: {pageCount: 3, pages: new Map([[2, sidebar], [3, original]])}});
  expect((harness.options as {enabled: boolean}).enabled).toBe(false);
});

it('stores a fingerprint-free scan without assuming that cached evidence exists', async () => {
  harness.cache.clear();
  const destroy = vi.fn(async () => {});
  harness.getDocument.mockReturnValue({destroy, promise: Promise.resolve({numPages: 1, fingerprints: [null, null],
    getPage: async () => ({getTextContent: async () => ({items: [{str: 'Saved quote', hasEOL: false}]}), cleanup: () => {}}),
  })});
  const book: ReaderBook = {id: 'no-fingerprint', title: 'Book', returnTo: '/', pdf: true, structureVersion: 1,
    pageCount: 1, position: null, progress: [], sections: [
      {id: 's', parentId: null, ord: 0, kind: 'section', title: 'Proof', minutes: {}, pageFrom: 1, pageTo: 1},
    ]};
  const documentKey = 'fingerprint-free-document';
  usePdfMarkEvidence({owner: 'owner', book, index: indexSections(book.sections), documentKey,
    loadPdf: async () => 'https://example.invalid/document.pdf', marks: [
      {id: 'm', source_id: book.id, section_id: 's', layer: 'original', kind: 'highlight', colour: 'blue',
        note: null, version: 1, anchor: {exact: 'Saved quote', prefix: '', suffix: '', page: 1}},
    ]});
  const result = await (harness.options as {queryFn: (context: {signal: AbortSignal}) => Promise<{
    documentId?: string; pages: Map<number, string>;
  }>}).queryFn({signal: new AbortController().signal});
  expect(result.documentId).toBeUndefined();
  expect(result.pages.get(1)).toBe('Saved quote');
  expect(harness.cache.get(JSON.stringify(pdfMarkEvidenceKey(documentKey)))).toBe(result);
  expect(destroy).toHaveBeenCalledTimes(1);
});
