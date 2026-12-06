import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useReadingSession} from '../../../src/features/reader/read/useReadingSession';
import {POSITION_DEBOUNCE_MS, PROGRESS_FLUSH_MS} from '../../../src/features/reader/shared/readingPosition';
import type {ReadingAnchor, ReadingPosition} from '../../../src/features/reader/shared/readingModel';

const savePosition = vi.fn<(position: ReadingPosition) => Promise<void>>();
const reportError = vi.fn();
let host: HTMLDivElement, root: Root;
let activeSession: ReturnType<typeof useReadingSession>;

function Session({restore = null, knownPositionTime = 0, pdfPane}: {
  restore?: ReadingAnchor | null; knownPositionTime?: number; pdfPane?: 'inline' | 'side' | 'dialog';
}) {
  const session = useReadingSession({
    sectionId: 'section', layer: 'original', restore, knownPositionTime, ready: true, trackTime: false,
    savePosition, saveProgress: async () => {}, reportError,
  });
  activeSession = session;
  return <div ref={session.root}>
    <div ref={session.scroller} data-scroller data-reader-scroll data-reader-pdf-scroll={pdfPane === 'inline' || undefined}><p>Reading text</p></div>
    {pdfPane === 'side' && <aside data-reader-scroll/>}
    {pdfPane === 'dialog' && <dialog data-reader-scroll/>}
  </div>;
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T13:00:00Z'));
  savePosition.mockReset().mockResolvedValue(undefined);
  reportError.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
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
