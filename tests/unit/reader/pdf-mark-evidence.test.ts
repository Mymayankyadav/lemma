import {expect, it} from 'vitest';
import type {ReaderMark} from '../../../src/data/reader';
import {indexSections} from '../../../src/features/reader/shared/readingModel';
import {quoteAnchor} from '../../../src/features/reader/tools/markAnchors';
import {collectPdfMarkEvidence, pdfMarkPages} from '../../../src/features/reader/tools/pdfMarkEvidence';
import {resolveMarkLocation} from '../../../src/features/reader/tools/markResolution';

const mark: ReaderMark = {id: 'm', source_id: 'b', section_id: 's', layer: 'original', kind: 'highlight',
  colour: 'blue', note: null, version: 1, anchor: quoteAnchor('A withdrawn quotation.', 0, 21, 2)};
const index = indexSections([{id: 's', parentId: null, ord: 0, kind: 'section', title: 'Proof',
  minutes: {}, pageFrom: 2, pageTo: 3}]);

it('verifies every relevant native page without mounting it and flags a removed quote', async () => {
  const read: number[] = [], cleaned: number[] = [];
  const pdf = {numPages: 3, fingerprints: ['current', null], getPage: async (page: number) => {
    read.push(page);
    return {getTextContent: async () => ({items: [{str: 'Replacement page ' + page, hasEOL: true}]}), cleanup: () => cleaned.push(page)};
  }} as unknown as Parameters<typeof collectPdfMarkEvidence>[0];
  const pages = pdfMarkPages([mark], index, pdf.numPages);
  expect(pages).toEqual([2, 3]);
  const evidence = await collectPdfMarkEvidence(pdf, pages, new AbortController().signal);
  expect(read).toEqual([2, 3]); expect(cleaned).toEqual([2, 3]);
  const content = {references: {names: new Map(), sections: new Map()}, original: {
    blocks: [], assets: {}, macros: {}, figures: new Map(), unplacedFigures: [],
  }};
  expect(resolveMarkLocation(mark, content, true, index.byId.get('s'), evidence).status).toBe('missing');
});

it('checks PDF identity and preserves native line breaks while collecting quote evidence', async () => {
  const read: number[] = [];
  const pdf = {numPages: 3, fingerprints: ['new-file', null], getPage: async (page: number) => {
    read.push(page);
    return {getTextContent: async () => ({items: [{str: 'A com-', hasEOL: true}, {str: 'pact set.', hasEOL: false}]}), cleanup: () => {}};
  }} as unknown as Parameters<typeof collectPdfMarkEvidence>[0];
  const old = {pageCount: 3, documentId: 'old-file', pages: new Map([[2, 'Withdrawn text']])};
  const evidence = await collectPdfMarkEvidence(pdf, [2], new AbortController().signal, old);
  expect(evidence.pages.get(2)).toBe('A com- pact set.');
  expect(evidence.documentId).toBe('new-file');
  await collectPdfMarkEvidence(pdf, [2], new AbortController().signal, evidence);
  expect(read).toEqual([2]);
});

it('does not reuse unidentified PDF evidence when the document has no fingerprint', async () => {
  const read: number[] = [];
  const pdf = {numPages: 3, fingerprints: [null, null], getPage: async (page: number) => {
    read.push(page);
    return {getTextContent: async () => ({items: [{str: 'Current page', hasEOL: false}]}), cleanup: () => {}};
  }} as unknown as Parameters<typeof collectPdfMarkEvidence>[0];
  const cached = {pageCount: 3, pages: new Map([[2, 'Unidentified old text']])};
  const result = await collectPdfMarkEvidence(pdf, [2], new AbortController().signal, cached);
  expect(result.documentId).toBeUndefined();
  expect(result.pages.get(2)).toBe('Current page');
  await collectPdfMarkEvidence(pdf, [2], new AbortController().signal);
  expect(read).toEqual([2, 2]);
});

it('cleans up and stops collecting native pages when verification is cancelled', async () => {
  const controller = new AbortController();
  const read: number[] = [], cleaned: number[] = [];
  const pdf = {numPages: 3, fingerprints: ['file', null], getPage: async (page: number) => {
    read.push(page);
    return {getTextContent: async () => {controller.abort(); return {items: []};}, cleanup: () => cleaned.push(page)};
  }} as unknown as Parameters<typeof collectPdfMarkEvidence>[0];
  let aborted: unknown;
  try {await collectPdfMarkEvidence(pdf, [2, 3], controller.signal);}
  catch (error) {aborted = error;}
  expect(controller.signal.aborted).toBe(true);
  expect(controller.signal.reason.name).toBe('AbortError');
  expect(aborted).toBe(controller.signal.reason);
  expect(read).toEqual([2]); expect(cleaned).toEqual([2]);
});
