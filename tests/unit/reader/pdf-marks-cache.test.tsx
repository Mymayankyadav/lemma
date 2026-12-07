import {act, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, it, vi} from 'vitest';
import type {ReaderMark} from '../../../src/data/reader';
import type {SectionContent} from '../../../src/features/reader/shared/readingContent';
import type {ReadingSection} from '../../../src/features/reader/shared/readingModel';
import {useMarkSurfaces, usePaintMarks} from '../../../src/features/reader/tools/ReaderMarks';
import {quoteAnchor} from '../../../src/features/reader/tools/markAnchors';
import {resolveMarkLocation, type PdfMarkEvidence} from '../../../src/features/reader/tools/markResolution';

it('keeps verified native PDF relocation across reader visits and discards another file or account', async () => {
  const client = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  const node = document.createElement('div');
  document.body.append(node);
  const text = 'A com- pact set admits a finite subcover.';
  const mark: ReaderMark = {id: 'm', source_id: 'b', section_id: 's', layer: 'original', kind: 'highlight',
    colour: 'blue', note: null, version: 1, anchor: quoteAnchor(text, 0, 15, 2)};
  const section: ReadingSection = {id: 's', parentId: null, ord: 0, kind: 'section', title: 'Compactness',
    minutes: {}, pageFrom: 2, pageTo: 3};
  const content: SectionContent = {references: {names: new Map(), sections: new Map()}, original: {
    blocks: [], assets: {}, macros: {}, figures: new Map(), unplacedFigures: [],
  }};
  let evidence: PdfMarkEvidence | undefined;
  function Visit({page, fingerprint = 'pdf-a', account = 'owner-a'}: {page: number; fingerprint?: string; account?: string}) {
    const ref = useRef<HTMLDivElement>(null);
    evidence = useMarkSurfaces(ref, page, true, JSON.stringify([account, 'b', 1])).evidence;
    return <div ref={ref}><div data-reader-mark-layer="original" data-reader-mark-pdf="">
      <div className="reader-pdf" data-reader-pdf-pages="3" data-reader-pdf-id={fingerprint}>
        <div className="textLayer" aria-label={'Selectable text for PDF page ' + page}>
          {page === 2 ? 'The introduction was replaced.' : text}
        </div>
      </div>
    </div></div>;
  }
  let root = createRoot(node);
  const render = (page: number, fingerprint?: string, account?: string) => act(async () => {
    root.render(<QueryClientProvider client={client}><Visit key={fingerprint + ':' + account}
      page={page} fingerprint={fingerprint} account={account}/></QueryClientProvider>);
  });
  try {
    await render(2);
    expect(resolveMarkLocation(mark, content, true, section, evidence).status).toBe('unverified');
    await render(3);
    expect(resolveMarkLocation(mark, content, true, section, evidence)).toEqual({status: 'found', page: 3});
    await act(async () => root.unmount());
    root = createRoot(node);
    await render(3);
    expect(resolveMarkLocation(mark, content, true, section, evidence)).toEqual({status: 'found', page: 3});
    await render(3, 'pdf-b');
    expect(resolveMarkLocation(mark, content, true, section, evidence).status).toBe('unverified');
    await render(2, 'pdf-b');
    expect(resolveMarkLocation(mark, content, true, section, evidence)).toEqual({status: 'found', page: 3});
    await render(3, 'pdf-b', 'owner-b');
    expect(resolveMarkLocation(mark, content, true, section, evidence).status).toBe('unverified');
  } finally {
    await act(async () => root.unmount());
    client.clear();
    node.remove();
  }
});

it('reveals a targeted quote again after native verification moves it to another page', async () => {
  const node = document.createElement('div'), first = document.createElement('span'), second = document.createElement('span');
  first.textContent = 'The sidebar copy.'; second.textContent = 'The original quotation.';
  document.body.append(node, first, second);
  first.scrollIntoView = vi.fn(); second.scrollIntoView = vi.fn();
  const a = document.createRange(); a.selectNodeContents(first);
  const b = document.createRange(); b.selectNodeContents(second);
  function Visit({page, range}: {page: number; range: Range}) {
    usePaintMarks([], new Map([['m', {status: 'found', page, ranges: [range]}]]), 'm');
    return null;
  }
  const root = createRoot(node);
  try {
    await act(async () => root.render(<Visit page={2} range={a}/>));
    await act(async () => root.render(<Visit page={2} range={a.cloneRange()}/>));
    expect(first.scrollIntoView).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<Visit page={3} range={b}/>));
    expect(second.scrollIntoView).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    node.remove(); first.remove(); second.remove();
  }
});
