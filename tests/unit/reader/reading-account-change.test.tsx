import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {webcrypto} from 'node:crypto';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useReadingSession} from '../../../src/features/reader/read/useReadingSession';
import {pendingReadingPosition, readPendingProgress} from '../../../src/features/reader/shared/positionCache';
import type {ReadingPosition, ProgressChange} from '../../../src/features/reader/shared/readingModel';
import type {ReaderCommand, ReaderReceipt} from '../../../src/data/reader';

const mocks = vi.hoisted(() => ({
  command: vi.fn<(command: ReaderCommand) => Promise<ReaderReceipt>>(),
  readPosition: vi.fn(), readProgress: vi.fn(), pdf: vi.fn(),
}));
vi.mock('../../../src/data', () => ({getApi: () => ({getSourcePdfUrl: mocks.pdf})}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/reader', () => ({reader: {command: mocks.command, readPosition: mocks.readPosition}}));
vi.mock('../../../src/reader/doc', () => ({parseReaderDocument: vi.fn(), parseReaderPdf: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  expect(table).toBe('reader_progress');
  const query = {select: () => query, eq: () => query, maybeSingle: mocks.readProgress};
  return query;
}})}));

let host: HTMLDivElement, root: Root, now: number;
const reportError = vi.fn();

function Session({savePosition, saveProgress}: {
  savePosition: (position: ReadingPosition) => Promise<void>; saveProgress: (change: ProgressChange) => Promise<void>;
}) {
  const session = useReadingSession({sectionId: 'section-a', layer: 'original', ready: true, trackTime: true,
    restore: {block: null, offset: 0, fraction: 0}, savePosition, saveProgress, reportError});
  return <div ref={session.root}><div ref={session.scroller} data-scroller>Account A's reading</div></div>;
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  localStorage.clear();
  sessionStorage.clear();
  mocks.command.mockReset();
  mocks.readPosition.mockReset().mockResolvedValue(null);
  mocks.readProgress.mockReset().mockResolvedValue({data: null, error: null});
  mocks.pdf.mockReset().mockResolvedValue(null);
  reportError.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

for (const nextOwner of ['owner-b', null]) it('keeps the first cleanup writes with A after ' + (nextOwner ? 'switching to B' : 'signing out'), async () => {
  const auth = await import('../../../src/data/authBoundary');
  auth.publishAuth({id: 'owner-a'});
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const dispatchedOwners: Array<string | null> = [];
  mocks.command.mockImplementation(async command => {
    dispatchedOwners.push(auth.authOwner());
    return {status: 'ok', operationId: command.operationId, actionNo: dispatchedOwners.length,
      changed: [{id: command.resource, version: 1}]};
  });
  // These closures have the verified owner supplied by Page for this visit.
  await act(async () => root.render(<Session
    savePosition={async position => {await liveReader.savePosition('book', position, 'owner-a');}}
    saveProgress={async change => {await liveReader.saveProgress('book', change, 'owner-a');}}/>));
  now = 2000;
  const scroller = host.querySelector<HTMLElement>('[data-scroller]')!;
  Object.defineProperties(scroller, {scrollHeight: {value: 1000}, clientHeight: {value: 400}});
  await act(async () => {
    scroller.scrollTop = 180;
    scroller.dispatchEvent(new Event('scroll'));
  });
  expect(mocks.command).not.toHaveBeenCalled();
  expect(pendingReadingPosition('owner-a', 'book', null)).toBeNull();
  expect(readPendingProgress('owner-a', 'book')).toEqual([]);

  auth.publishAuth(nextOwner ? {id: nextOwner} : null);
  await act(async () => root.render(null));
  expect(pendingReadingPosition('owner-a', 'book', null)).toMatchObject({sectionId: 'section-a', anchor: {fraction: .3}});
  expect(readPendingProgress('owner-a', 'book')).toMatchObject([{change: {sectionId: 'section-a', seconds: 2}}]);
  expect(pendingReadingPosition('owner-b', 'book', null)).toBeNull();
  expect(readPendingProgress('owner-b', 'book')).toEqual([]);
  expect(mocks.command).not.toHaveBeenCalled();
  expect(mocks.readPosition).not.toHaveBeenCalled();
  expect(mocks.readProgress).not.toHaveBeenCalled();
  await expect(liveReader.resumePosition('book', 'owner-a')).rejects.toMatchObject({code: 'auth'});
  await expect(liveReader.resumeProgress('book', () => {}, 'owner-a')).rejects.toMatchObject({code: 'auth'});
  await expect(liveReader.saveProgress('book', {sectionId: 'empty', layer: 'original', seconds: 0, finished: false}, 'owner-a'))
    .rejects.toMatchObject({code: 'auth'});
  await expect(liveReader.pdfUrl('book', 'owner-a')).rejects.toMatchObject({code: 'auth'});
  expect(mocks.readProgress).not.toHaveBeenCalled();
  expect(mocks.pdf).not.toHaveBeenCalled();

  auth.publishAuth({id: 'owner-a'});
  for (let replay = 0; replay < 2; replay++) {
    await liveReader.resumePosition('book', 'owner-a');
    await liveReader.resumeProgress('book', () => {}, 'owner-a');
  }
  expect(dispatchedOwners).toEqual(['owner-a', 'owner-a']);
  expect(mocks.command.mock.calls.map(([command]) => command.resource)).toEqual(['reader_positions', 'reader_progress']);
  expect(mocks.command.mock.calls[1][0]).toMatchObject({patch: {seconds_read: 2}});
  expect(pendingReadingPosition('owner-a', 'book', null)).toBeNull();
  expect(readPendingProgress('owner-a', 'book')).toEqual([]);
});
