import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useReadingSession} from '../../../src/features/reader/read/useReadingSession';
import {POSITION_DEBOUNCE_MS, PROGRESS_FLUSH_MS} from '../../../src/features/reader/shared/readingPosition';
import type {ReadingAnchor, ReadingPosition} from '../../../src/features/reader/shared/readingModel';

const savePosition = vi.fn<(position: ReadingPosition) => Promise<void>>();
const reportError = vi.fn();
let host: HTMLDivElement, root: Root;

function Session({restore = null}: {restore?: ReadingAnchor | null}) {
  const session = useReadingSession({
    sectionId: 'section', layer: 'original', restore, ready: true, trackTime: false,
    savePosition, saveProgress: async () => {}, reportError,
  });
  return <div ref={session.root}><div ref={session.scroller} data-scroller><p>Reading text</p></div></div>;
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
