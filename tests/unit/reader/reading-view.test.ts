import {describe, expect, it, vi} from 'vitest';
import {readerLayout, resolveReadingVisit, indexSections, siblingSections, applyProgress, type ReadingSection} from '../../../src/features/reader/shared/readingModel';
import {captureReadingAnchor, readingClock, restoreReadingAnchor, READING_IDLE_MS} from '../../../src/features/reader/shared/readingPosition';
import {readingWriteQueue} from '../../../src/features/reader/shared/positionCache';
import {safeBookSvg} from '../../../src/features/reader/shared/readingAssets';
import {locationTarget, matchingQuoteOffsets, placeFigures} from '../../../src/features/reader/shared/readingContent';
import type {ReaderBlock} from '../../../src/reader/doc';

const ch: ReadingSection = {id: 'chapter', parentId: null, ord: 0, title: 'Complex Analysis', kind: 'chapter', minutes: {}};
const first: ReadingSection = {id: 'first', parentId: ch.id, ord: 1, title: 'The winding number', kind: 'section', anchor: 'sec:winding', minutes: {original: 6}};
const next: ReadingSection = {id: 'next', parentId: ch.id, ord: 2, title: 'Cauchy’s formula', kind: 'section', minutes: {}};

describe('reading layout and routing', () => {
  it('uses one column at 390 and 899 px and opens three panes starting at 900 px', () => {
    expect([390, 899, 900, 1180, 1440].map(readerLayout)).toEqual(['phone', 'phone', 'wide', 'wide', 'wide']);
  });

  it('orders the parent before its children and follows the next readable section', () => {
    const index = indexSections([next, first, ch]);
    expect(index.contents.map(row => [row.section.id, row.depth])).toEqual([['chapter', 0], ['first', 1], ['next', 1]]);
    expect(siblingSections(index, first)).toEqual({previous: ch, next});
  });

  it('finds navigation neighbors for a directly opened theorem outside the contents list', () => {
    const theorem: ReadingSection = {id: 'lemma', parentId: first.id, ord: 2, title: 'The theorem', kind: 'theorem', minutes: {}};
    const after = {...next, ord: 3};
    const index = indexSections([after, theorem, first, ch]);
    const visit = resolveReadingVisit(index, null, theorem.id, new URLSearchParams());
    expect(visit.section).toBe(theorem);
    expect(index.contents.map(({section}) => section.id)).toEqual([ch.id, first.id, after.id]);
    expect(siblingSections(index, theorem)).toEqual({previous: first, next: after});
  });

  it('restores a saved layer and position while direct links choose their original section and anchor', () => {
    const index = indexSections([ch, first, next]);
    const anchor = {block: 'block-7', offset: 0.2, fraction: 0.25};
    const saved = {sectionId: first.id, layer: 'explained' as const, anchor, updatedAt: 50};
    expect(resolveReadingVisit(index, saved, undefined, new URLSearchParams())).toMatchObject({section: first, layer: 'explained', restore: anchor});
    expect(resolveReadingVisit(index, saved, 'sec:winding', new URLSearchParams('anchor=block-8&page=2')))
      .toMatchObject({section: first, layer: 'original', anchor: 'block-8', page: 2, restore: null});
    const pdfAnchor = {block: null, fraction: 0, offset: 0, page: 3};
    expect(resolveReadingVisit(index, {...saved, layer: 'original', anchor: pdfAnchor},
      first.id, new URLSearchParams('layer=original&page=2'), true))
      .toMatchObject({section: first, layer: 'original', page: undefined, restore: pdfAnchor, openPdf: true});
    expect(resolveReadingVisit(index, saved, next.id, new URLSearchParams())).toMatchObject({section: next, layer: 'original', restore: null});
    expect(resolveReadingVisit(index, saved, 'missing', new URLSearchParams()).section).toBeUndefined();
  });

  it('retains the saved primary layer on wide visits and resumes Original where its side pane is absent', () => {
    const index = indexSections([ch, first, next]);
    const anchor = {block: null, offset: 0, fraction: 0, originalText: true,
      quote: {exact: 'Original words', prefix: '', suffix: ''}};
    const saved = {sectionId: first.id, layer: 'crash' as const, anchor, updatedAt: 50};
    expect(resolveReadingVisit(index, saved, first.id, new URLSearchParams()))
      .toMatchObject({layer: 'crash', restore: anchor});
    expect(resolveReadingVisit(index, {...saved, layer: 'explained'}, first.id, new URLSearchParams()))
      .toMatchObject({layer: 'explained', restore: anchor});
    expect(resolveReadingVisit(index, saved, first.id, new URLSearchParams(), false, false))
      .toMatchObject({layer: 'original', restore: anchor});
    expect(resolveReadingVisit(index, saved, first.id, new URLSearchParams('layer=crash')))
      .toMatchObject({layer: 'crash', restore: anchor});
    expect(resolveReadingVisit(index, saved, first.id, new URLSearchParams('anchor=new-target')))
      .toMatchObject({layer: 'original', restore: null, anchor: 'new-target'});
  });
});

describe('reading progress and position writes', () => {
  it('counts focused time up to the idle limit and excludes background time', () => {
    const clock = readingClock(0, true);
    expect(clock.take(1_900)).toBe(1);
    clock.active(2_100, false);
    expect(clock.take(20_000)).toBe(1);
    clock.active(30_000, true);
    expect(clock.take(30_000 + READING_IDLE_MS + 10_000)).toBe(60);
    expect(clock.take(120_000)).toBe(0);
    clock.activity(121_000);
    expect(clock.take(122_950)).toBe(2);
  });

  it('increments the saved layer only and preserves its terminal state', () => {
    const start = {sectionId: 'first', layer: 'crash' as const, seconds: 7, finished: false};
    const previous = applyProgress(undefined, start);
    expect(previous).toEqual({sectionId: 'first', layer: 'crash', seconds: 7, state: 'reading'});
    const done = applyProgress(previous, {...start, seconds: 2, finished: true});
    expect(done).toMatchObject({seconds: 9, state: 'done'});
    expect(applyProgress(done, {...start, seconds: 1})).toMatchObject({seconds: 10, state: 'done'});
  });

  it('keeps writes in order across navigation and continues after a failed request', async () => {
    const enqueue = readingWriteQueue();
    const events: string[] = [];
    let complete!: () => void;
    const first = enqueue('book', async () => {
      events.push('old position');
      await new Promise<void>(resolve => {complete = resolve;});
      throw Error('offline');
    });
    const second = enqueue('book', async () => {events.push('new position');});
    await Promise.resolve();
    await Promise.resolve();
    complete();
    await first.then(undefined, () => {});
    await second;
    expect(events).toEqual(['old position', 'new position']);
  });

  it('uses quote context to place the figure beside the matching paragraph', () => {
    const quote = {exact: 'the loop', prefix: 'Outside', suffix: 'the count is zero'};
    expect([...matchingQuoteOffsets('Inside the loop the count is one. Outside the loop the count is zero.', quote)]).toEqual([42]);
    const block = {id: 'p', type: 'paragraph' as const, content: [{type: 'text' as const, text: 'Outside the loop the count is zero'}]};
    const figure = {id: 'plot', source_id: 'book', section_id: 'first', version: 1,
      author: 'claude' as const, spec: {}, caption: '', anchor: quote};
    expect(placeFigures([block], [figure], new Map(), 'first', true).figures.get('p')).toEqual([figure]);
    expect(placeFigures([], [figure], new Map(), 'first', false).unplacedFigures).toEqual([]);
  });

  it('keeps a repeated quote on its PDF page when its context spans separate blocks', () => {
    const paragraph = (id: string, page: number, text: string) => ({
      id, page, type: 'paragraph' as const, content: [{type: 'text' as const, text}],
    });
    const blocks = [
      paragraph('earlier', 2, 'The count is constant.'),
      paragraph('context', 3, 'Move within the loop.'),
      paragraph('target', 3, 'The count is constant.'),
    ];
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: 'The count is constant.', prefix: 'Move within the loop.', suffix: '', page: 3},
    };
    const {figures} = placeFigures(blocks, [figure], new Map(), 'first', true);
    expect([...figures]).toEqual([['target', [figure]]]);
  });

  it('keeps a figure on its cited PDF page when the quote matches an earlier caption label', () => {
    const blocks: ReaderBlock[] = [
      {id: 'caption', page: 2, type: 'figure', caption: [{type: 'text', text: 'Figure 1'}]},
      {id: 'target', page: 3, type: 'paragraph', content: [{type: 'text', text: 'See Figure 1'}]},
    ];
    const references = new Map([['Figure 1', {sectionId: 'first', anchor: 'caption'}]]);
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: 'Figure 1', prefix: 'See', suffix: '', page: 3},
    };
    const {figures} = placeFigures(blocks, [figure], references, 'first', true);
    expect([...figures]).toEqual([['target', [figure]]]);
  });

  it('places a row label and direct equation-row anchor beside their containing block', () => {
    const blocks: ReaderBlock[] = [{
      id: 'align', type: 'equation', page: 3, tex: 'a &= b \\\\ c &= d', rows: [{number: '1'}, {label: 'eq:second', number: '2'}],
    }];
    const target = locationTarget(new Map([['source', 'first']]), {sectionId: 'source', blockId: 'align', row: 1})!;
    const references = new Map([['eq:second', target]]);
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: 'eq:second', prefix: '', suffix: '', page: 3},
    };
    const direct = {...figure, id: 'direct', anchor: {...figure.anchor, exact: target.anchor!}};
    expect([...placeFigures(blocks, [figure, direct], references, 'first', true).figures]).toEqual([['align', [figure, direct]]]);
    const otherPage = {...figure, anchor: {...figure.anchor, page: 2}};
    expect(placeFigures(blocks, [otherPage], references, 'first', false).figures.size).toBe(0);
  });

  it('prefers a matching quote context over a same-page caption alias', () => {
    const blocks: ReaderBlock[] = [
      {id: 'caption', page: 3, type: 'figure', caption: [{type: 'text', text: 'Figure 1'}]},
      {id: 'target', page: 3, type: 'paragraph', content: [{type: 'text', text: 'Compare Figure 1 with the real winding curve.'}]},
    ];
    const references = new Map([['Figure 1', {sectionId: 'first', anchor: 'caption'}]]);
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: 'Figure 1', prefix: 'Compare ', suffix: ' with the real winding curve.', page: 3},
    };
    expect([...placeFigures(blocks, [figure], references, 'first', true).figures]).toEqual([['target', [figure]]]);
    const bareLabel = {...figure, anchor: {...figure.anchor, prefix: '', suffix: ''}};
    expect([...placeFigures(blocks, [bareLabel], references, 'first', true).figures]).toEqual([['caption', [bareLabel]]]);
  });

  it('resolves a Unicode offset without a quote and keeps the saved PDF page', () => {
    const blocks: ReaderBlock[] = [
      {id: 'earlier-page', page: 2, type: 'paragraph', content: [{type: 'text', text: 'Back'}]},
      {id: 'symbols', page: 3, type: 'paragraph', content: [{type: 'text', text: '🥎🥎'}]},
      {id: 'target', page: 3, type: 'paragraph', content: [{type: 'text', text: 'Current'}]},
    ];
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: '', prefix: '', suffix: '', page: 3, start: 8, end: 9},
    };
    expect([...placeFigures(blocks, [figure], new Map(), 'first', false).figures]).toEqual([['target', [figure]]]);
    const otherPage = {...figure, anchor: {...figure.anchor, page: 2}};
    expect(placeFigures(blocks, [otherPage], new Map(), 'first', false).figures.size).toBe(0);
  });

  it('prefers a saved offset when the same quote appears in two blocks on one page', () => {
    const text = 'The count is constant.';
    const blocks: ReaderBlock[] = [
      {id: 'earlier', page: 3, type: 'paragraph', content: [{type: 'text', text}]},
      {id: 'target', page: 3, type: 'paragraph', content: [{type: 'text', text}]},
    ];
    const references = new Map([[text, {sectionId: 'first', anchor: 'earlier'}]]);
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: text, prefix: '', suffix: '', page: 3, start: text.length + 1, end: text.length * 2 + 1},
    };
    expect([...placeFigures(blocks, [figure], references, 'first', true).figures]).toEqual([['target', [figure]]]);
  });

  it('places a quote that spans blocks at the start of the quote on its saved page', () => {
    const blocks: ReaderBlock[] = [
      {id: 'earlier-page', page: 2, type: 'paragraph', content: [{type: 'text', text: '🪢 Earlier loop next step.'}]},
      {id: 'lead', page: 3, type: 'paragraph', content: [{type: 'text', text: 'Lead'}]},
      {id: 'target', page: 3, type: 'paragraph', content: [{type: 'text', text: 'the loop'}]},
      {id: 'continuation', page: 3, type: 'paragraph', content: [{type: 'text', text: 'next step'}]},
    ];
    const start = Array.from('🪢 Earlier loop next step. Lead the ').length;
    const quote = {exact: 'loop next', prefix: 'the', suffix: 'step', page: 3};
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {...quote, start, end: start + quote.exact.length},
    };
    expect([...placeFigures(blocks, [figure], new Map(), 'first', false).figures]).toEqual([['target', [figure]]]);
    const quoteOnly = {...figure, anchor: quote};
    expect([...placeFigures(blocks, [quoteOnly], new Map(), 'first', false).figures]).toEqual([['target', [quoteOnly]]]);
  });

  it('includes LaTeX figure prose when matching quotes and indexing later offsets', () => {
    const blocks: ReaderBlock[] = [
      {id: 'source-figure', type: 'figure', body: [{type: 'text', text: 'A visible figure body.'}],
        caption: [{type: 'text', text: 'Diagram'}]},
      {id: 'after', type: 'paragraph', content: [{type: 'text', text: 'The next example.'}]},
    ];
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: 'visible figure body', prefix: '', suffix: ''},
    };
    const start = 'A visible figure body. Diagram '.length;
    const after = {...figure, id: 'after-plot', anchor: {exact: '', prefix: '', suffix: '', start, end: start + 3}};
    expect([...placeFigures(blocks, [figure, after], new Map(), 'first', true).figures]).toEqual([
      ['source-figure', [figure]], ['after', [after]],
    ]);
  });

  it('matches a quote from an EPUB figure child into its caption in reading order', () => {
    const blocks: ReaderBlock[] = [{
      id: 'source-figure', type: 'figure', caption: [{type: 'text', text: 'Diagram'}],
      blocks: [{id: 'explanation', type: 'paragraph', content: [{type: 'text', text: 'A short proof'}]}],
    }];
    const figure = {
      id: 'plot', source_id: 'book', section_id: 'first', version: 1, author: 'claude' as const,
      spec: {}, caption: '', anchor: {exact: 'proof Diagram', prefix: 'short', suffix: ''},
    };
    expect([...placeFigures(blocks, [figure], new Map(), 'first', true).figures]).toEqual([['explanation', [figure]]]);
  });
});

it('removes active and externally referenced content from an archived SVG', () => {
  const xml = '<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script><defs><path id="shape" d="M0 0h3"/></defs>' +
    '<use href="#shape"/><image href="https://example.invalid/x"/><circle onclick="bad()" fill="url(https://example.invalid/x)"/></svg>';
  const safe = safeBookSvg(new TextEncoder().encode(xml));
  expect(safe).toContain('id="shape"');
  expect(safe).toContain('href="#shape"');
  expect(safe).not.toContain('example.invalid');
  expect(safe).not.toContain('bad()');
});

it('reopens a proof when the saved quote is inside its collapsed body', () => {
  const scroller = document.createElement('div');
  scroller.innerHTML = '<div data-reader-block="proof"><details><summary>Proof</summary>' +
    '<p>The count is constant on a connected region.</p></details></div>';
  const block = scroller.firstElementChild as HTMLElement;
  vi.spyOn(block, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 120, 300, 100));
  restoreReadingAnchor(scroller, {
    block: null, offset: 0, fraction: 0,
    quote: {exact: 'The count is constant', prefix: '', suffix: 'on a connected region.'},
  });
  expect(scroller.querySelector('details')?.open).toBe(true);
  expect(scroller.scrollTop).toBeGreaterThan(120);
});

it('resumes the visible conclusion without opening a long collapsed proof', () => {
  const scroller = document.createElement('div');
  scroller.innerHTML = '<div data-reader-block="theorem"><p>The theorem.</p><details><summary>Proof</summary>' +
    '<p>' + 'A hidden argument. '.repeat(100) + '</p></details><p>The conclusion stays visible.</p></div>';
  const block = scroller.firstElementChild!;
  const proof = block.querySelector('details')!;
  vi.spyOn(block, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  vi.spyOn(block, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 300, proof.open ? 4000 : 300));
  scroller.scrollTop = 180;
  const {quote} = captureReadingAnchor(scroller);
  expect(quote?.exact).toContain('stays visible');
  expect(quote?.start).toBeGreaterThan(1000);

  scroller.scrollTop = 0;
  restoreReadingAnchor(scroller, {block: null, offset: 0, fraction: 0, quote});
  expect(proof.open).toBe(false);
  expect(scroller.scrollTop).toBeGreaterThan(170);
  expect(scroller.scrollTop).toBeLessThanOrEqual(180);
});

it('restores a saved Unicode offset among identical quotes in the same paragraph', () => {
  const scroller = document.createElement('div');
  const block = document.createElement('p');
  block.dataset.readerBlock = 'repeated';
  block.textContent = '🧮 One repeated example. '.repeat(200).trim();
  scroller.append(block);
  vi.spyOn(block, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
  vi.spyOn(block, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -scroller.scrollTop, 300, 1000));
  scroller.scrollTop = 700;
  const {quote} = captureReadingAnchor(scroller);
  expect(quote?.exact).toContain('One repeated example.');

  scroller.scrollTop = 0;
  restoreReadingAnchor(scroller, {block: null, offset: 0, fraction: 0, quote});
  expect(scroller.scrollTop).toBeCloseTo(700, 0);
});

it('round-trips an offset-only anchor for a figure without text and accepts offsets into text', () => {
  const scroller = document.createElement('div');
  scroller.innerHTML = '<p data-reader-block="before">Before</p><figure data-reader-block="image"><img alt=""></figure>' +
    '<p data-reader-block="after">After</p>';
  [...scroller.children].forEach((block, index) => {
    vi.spyOn(block, 'getClientRects').mockReturnValue([new DOMRect()] as unknown as DOMRectList);
    vi.spyOn(block, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, index * 100 - scroller.scrollTop, 300, 100));
  });
  scroller.scrollTop = 110;
  const {quote} = captureReadingAnchor(scroller);
  const offsetAnchor = {exact: '', prefix: '', suffix: '', start: 7, end: 7};
  expect(quote).toEqual(offsetAnchor);
  scroller.scrollTop = 0;
  restoreReadingAnchor(scroller, {block: null, offset: 0, fraction: 0, quote});
  expect(scroller.scrollTop).toBe(100);
  restoreReadingAnchor(scroller, {block: null, offset: 0, fraction: 0, quote: {...offsetAnchor, start: 10, end: 11}});
  expect(scroller.scrollTop).toBe(240);
});
