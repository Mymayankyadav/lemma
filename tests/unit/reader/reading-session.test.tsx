import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useReadingSession} from '../../../src/features/reader/read/useReadingSession';
import {POSITION_DEBOUNCE_MS, PROGRESS_FLUSH_MS} from '../../../src/features/reader/shared/readingPosition';
import type {ReadingAnchor, ReadingLayer, ReadingPosition} from '../../../src/features/reader/shared/readingModel';

const savePosition = vi.fn<(position: ReadingPosition) => Promise<void>>();
const saveProgress = vi.fn(async () => {});
const reportError = vi.fn();
let host: HTMLDivElement, root: Root;
let activeSession: ReturnType<typeof useReadingSession>;

function Session({restore = null, knownPositionTime = 0, pdfPane, textPane = false, layer = 'original', timeLayer = layer, trackTime = false, timePaused = false}: {
  restore?: ReadingAnchor | null; knownPositionTime?: number; pdfPane?: 'inline' | 'side' | 'dialog';
  textPane?: boolean; layer?: ReadingLayer; timeLayer?: ReadingLayer; trackTime?: boolean; timePaused?: boolean;
}) {
  const session = useReadingSession({
    sectionId: 'section', layer, timeLayer, restore, knownPositionTime, ready: true, trackTime, timePaused,
    savePosition, saveProgress, reportError,
  });
  activeSession = session;
  return <div ref={session.root}>
    <div ref={session.scroller} data-scroller data-reader-scroll data-reader-pdf-scroll={pdfPane === 'inline' || undefined}><p>Reading text</p></div>
    {pdfPane === 'side' && <aside data-reader-scroll/>}
    {pdfPane === 'dialog' && <dialog data-reader-scroll/>}
    {textPane && <aside ref={session.original} data-reader-scroll><div data-reader-block="original-paragraph">Original passage to resume.</div></aside>}
  </div>;
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T13:00:00Z'));
  savePosition.mockReset().mockResolvedValue(undefined);
  saveProgress.mockClear();
  reportError.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

it('saves and restores the Original text pane beside an unwritten Crash layer without a passive write', async () => {
  const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.dataset.readerBlock ? -(this.parentElement?.scrollTop ?? 0) : 0, 300, 400);
  });
  await act(async () => root.render(<Session textPane layer="crash" timeLayer="original"/>));
  const pane = host.querySelector<HTMLElement>('aside')!;
  Object.defineProperties(pane, {scrollHeight: {value: 1000}, clientHeight: {value: 400}});
  await act(async () => {
    pane.scrollTop = 160;
    pane.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  const saved = savePosition.mock.lastCall?.[0];
  expect(saved).toMatchObject({layer: 'crash', anchor: {originalText: true, block: 'original-paragraph', quote: {exact: expect.any(String)}}});
  expect(saved!.anchor.quote!.exact.length).toBeGreaterThan(0);
  await act(async () => root.unmount());
  root = createRoot(host);
  savePosition.mockClear();
  // The server stores the quote, not the viewport's fraction or DOM block ID.
  const restore = {...saved!.anchor, block: null, fraction: 0, offset: 0};
  await act(async () => root.render(<Session textPane layer="crash" timeLayer="original" restore={restore}/>));
  const restoredPane = host.querySelector<HTMLElement>('aside')!;
  expect(restoredPane.scrollTop).toBeGreaterThan(100);
  expect(host.querySelector<HTMLElement>('[data-scroller]')!.scrollTop).toBe(0);
  await act(async () => {
    restoredPane.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS);
  });
  expect(savePosition).not.toHaveBeenCalled();
  rects.mockRestore();
});

it('attributes time to the pane being read and preserves subsecond time across switches', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  await act(async () => root.render(<Session pdfPane="side" layer="explained" trackTime/>));
  const pane = host.querySelector<HTMLElement>('aside')!;
  const primary = host.querySelector<HTMLElement>('[data-scroller]')!;
  pane.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  const frame = document.createElement('div');
  pane.append(frame);
  frame.getBoundingClientRect = () => new DOMRect(0, -pane.scrollTop, 300, 2000);
  activeSession.trackPdf(frame, 1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
    pane.scrollTop = 200;
    pane.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(2500);
    primary.dispatchEvent(new Event('pointerdown', {bubbles: true}));
    await vi.advanceTimersByTimeAsync(500);
    pane.dispatchEvent(new Event('pointerdown', {bubbles: true}));
    await vi.advanceTimersByTimeAsync(500);
    activeSession.flush();
  });
  expect(saveProgress.mock.calls.map(([change]) => change)).toEqual([
    {sectionId: 'section', layer: 'explained', seconds: 2, finished: false},
    {sectionId: 'section', layer: 'original', seconds: 3, finished: false},
  ]);
});

it('starts the visible Explained clock when a saved Original text pane is absent', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  const restore = {block: null, offset: 0, fraction: 0, originalText: true,
    quote: {exact: 'Original passage', prefix: '', suffix: ''}};
  await act(async () => root.render(<Session layer="explained" restore={restore} trackTime/>));
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(saveProgress.mock.calls).toEqual([[{sectionId: 'section', layer: 'explained', seconds: 10, finished: false}]]);
});

it('returns time to Explained when its secondary Original text pane is removed', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  await act(async () => root.render(<Session textPane layer="explained" trackTime/>));
  await act(async () => {
    host.querySelector('aside')!.dispatchEvent(new Event('pointerdown', {bubbles: true}));
    await vi.advanceTimersByTimeAsync(3_000);
  });
  await act(async () => root.render(<Session layer="explained" trackTime/>));
  await act(async () => vi.advanceTimersByTimeAsync(7_000));
  expect(saveProgress.mock.calls).toEqual([
    [{sectionId: 'section', layer: 'explained', seconds: 7, finished: false}],
    [{sectionId: 'section', layer: 'original', seconds: 3, finished: false}],
  ]);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('pauses the reading clock while a non-reading dialog has focus and resumes it when dismissed', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(performance, 'now').mockImplementation(Date.now);
  await act(async () => root.render(<Session trackTime/>));
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  await act(async () => root.render(<Session trackTime timePaused/>));
  await act(async () => vi.advanceTimersByTimeAsync(17_000));
  expect(saveProgress.mock.calls).toEqual([[{sectionId: 'section', layer: 'original', seconds: 3, finished: false}]]);

  await act(async () => root.render(<Session trackTime/>));
  await act(async () => vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS));
  expect(saveProgress.mock.lastCall).toEqual([{sectionId: 'section', layer: 'original', seconds: 10, finished: false}]);
  expect(savePosition).toHaveBeenCalledTimes(1);
});

it('retries a failed position on the periodic tick without another scroll or online event', async () => {
  savePosition.mockRejectedValueOnce(new Error('Temporary service failure'));
  await act(async () => root.render(<Session/>));
  await act(async () => vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS));
  expect(savePosition).toHaveBeenCalledTimes(1);
  expect(reportError).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS - POSITION_DEBOUNCE_MS));
  expect(savePosition).toHaveBeenCalledTimes(2);
  expect(savePosition.mock.calls[1][0]).toEqual(savePosition.mock.calls[0][0]);
});

it('does not turn a restored position or its scroll event into a new reading action', async () => {
  await act(async () => root.render(<Session restore={{block: null, offset: 0, fraction: 0}}/>));
  const scroller = host.querySelector<HTMLElement>('[data-scroller]')!;
  Object.defineProperties(scroller, {scrollHeight: {value: 1000}, clientHeight: {value: 400}});
  await act(async () => {
    scroller.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS * 2);
  });
  expect(savePosition).not.toHaveBeenCalled();
  await act(async () => {
    scroller.scrollTop = 120;
    scroller.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  expect(savePosition).toHaveBeenCalledTimes(1);
  expect(savePosition.mock.calls[0][0].anchor.fraction).toBe(.2);
});

it('orders a new movement after the position opened from a device with a faster clock', async () => {
  vi.setSystemTime(105_000);
  const restore: ReadingAnchor = {block: null, offset: 0, fraction: 0};
  await act(async () => root.render(<Session restore={restore} knownPositionTime={160_000}/>));
  const scroller = host.querySelector<HTMLElement>('[data-scroller]')!;
  Object.defineProperties(scroller, {scrollHeight: {value: 1000}, clientHeight: {value: 400}});
  await act(async () => vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS));
  expect(savePosition).not.toHaveBeenCalled();
  await act(async () => {
    scroller.scrollTop = 120;
    scroller.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  expect(savePosition.mock.calls[0][0].updatedAt).toBe(160_001);
  vi.setSystemTime(104_000);
  await act(async () => {
    scroller.scrollTop = 240;
    scroller.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  expect(savePosition.mock.calls[1][0].updatedAt).toBe(160_002);
  await act(async () => root.render(<Session restore={restore} knownPositionTime={200_000}/>));
  await act(async () => vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS));
  expect(savePosition).toHaveBeenCalledTimes(2);
  await act(async () => {
    scroller.scrollTop = 300;
    scroller.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  expect(savePosition.mock.calls[2][0].updatedAt).toBe(200_001);
});

for (const mode of ['inline', 'side', 'dialog'] as const) it('restores and saves a scanned PDF offset in the ' + mode + ' scroller', async () => {
  const restore: ReadingAnchor = {block: null, offset: 0, fraction: 0, page: 2, pdfOffset: .4};
  await act(async () => root.render(<Session restore={restore} pdfPane={mode}/>));
  const pane = host.querySelector<HTMLElement>(mode === 'inline' ? '[data-scroller]' : mode === 'side' ? 'aside' : 'dialog')!;
  Object.defineProperties(pane, {scrollHeight: {value: 2200}, clientHeight: {value: 400}});
  pane.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  const frame = document.createElement('div');
  pane.append(frame);
  let height = 2000;
  frame.getBoundingClientRect = () => new DOMRect(0, 200 - pane.scrollTop, 300, height);
  let release = activeSession.trackPdf(frame, 2);
  expect(pane.scrollTop).toBe(1000);
  await act(async () => {
    pane.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(PROGRESS_FLUSH_MS);
  });
  expect(savePosition).not.toHaveBeenCalled();
  await act(async () => {
    pane.scrollTop = 1200;
    pane.dispatchEvent(new Event('scroll'));
  });
  // Rotation/repaint during a pending debounce preserves both the reading
  // point and the observation; it does not silently cancel the pending save.
  release?.();
  height = 1000;
  release = activeSession.trackPdf(frame, 2);
  expect(pane.scrollTop).toBe(700);
  await act(async () => {
    pane.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  expect(savePosition).toHaveBeenCalledTimes(1);
  expect(savePosition.mock.calls[0][0].anchor).toMatchObject({page: 2, pdfOffset: .5});
  // Closing a dialog before debounce must not substitute the main text anchor.
  await act(async () => {
    pane.scrollTop = 800;
    pane.dispatchEvent(new Event('scroll'));
    release?.();
    frame.remove();
    await vi.advanceTimersByTimeAsync(POSITION_DEBOUNCE_MS);
  });
  expect(savePosition.mock.calls[1][0].anchor).toMatchObject({page: 2, pdfOffset: .6});
});
