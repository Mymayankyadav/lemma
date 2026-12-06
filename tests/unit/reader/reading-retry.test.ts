import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {ReaderCommand, ReaderProgress, ReaderReceipt} from '../../../src/data/reader';
import {readPendingProgress} from '../../../src/features/reader/shared/positionCache';

type ProgressCommand = Extract<ReaderCommand, {resource: 'reader_progress'}>;

const mocks = vi.hoisted(() => ({
  command: vi.fn<(command: ProgressCommand) => Promise<ReaderReceipt>>(),
  read: vi.fn<(table: string, filters: Map<string, string>) => Promise<{data: ReaderProgress | null; error: null}>>(),
  owner: 'owner',
  generation: 2,
  accountChanged: () => {},
}));

vi.mock('../../../src/data', () => ({getApi: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({
  authGeneration: () => mocks.generation,
  authOwner: () => mocks.owner,
  authSignedOut: () => false,
  onAccountChange: (callback: () => void) => {mocks.accountChanged = callback;},
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/reader', () => ({reader: {command: mocks.command}}));
vi.mock('../../../src/reader/doc', () => ({parseReaderDocument: vi.fn(), parseReaderPdf: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({
  liveClient: () => ({
    from: (table: string) => ({
      select: () => {
        const filters = new Map<string, string>();
        const query = {
          eq: (column: string, value: string) => {filters.set(column, value); return query;},
          maybeSingle: () => mocks.read(table, filters),
        };
        return query;
      },
    }),
  }),
}));

const book = 'book';
const earlier = {sectionId: 'earlier', layer: 'original' as const, seconds: 7, finished: true};
const next = {sectionId: 'next', layer: 'explained' as const, seconds: 3, finished: false};
const finished = {sectionId: earlier.sectionId, layer: earlier.layer, seconds: earlier.seconds, state: 'done'};

function progressServer() {
  const rows = new Map<string, ReaderProgress>();
  const receipts = new Map<string, ReaderReceipt>();
  const rowKey = (owner: string | undefined, section: string | undefined, layer: string | undefined) => [owner, section, layer].join('/');
  const deliver = vi.fn(async (_command: ProgressCommand, commit: () => ReaderReceipt) => commit());
  mocks.command.mockImplementation(command => deliver(command, () => {
    const receiptKey = [mocks.owner, command.operationId].join('/');
    const priorReceipt = receipts.get(receiptKey);
    if (priorReceipt) return priorReceipt;
    const {source_id, section_id, layer} = command.target;
    const key = rowKey(mocks.owner, section_id, layer);
    const previous = rows.get(key);
    const version = (previous?.version ?? 0) + 1;
    expect(command.expectedVersion).toBe(version - 1);
    const id = previous?.id ?? section_id;
    rows.set(key, {id, source_id, section_id, layer, version, status: command.patch.status, seconds_read: command.patch.seconds_read ?? 0});
    const receipt = {status: 'ok', operationId: command.operationId, actionNo: receipts.size + 1, changed: [{id, version}]} as const;
    const result: ReaderReceipt = {...receipt, changed: [...receipt.changed]};
    receipts.set(receiptKey, result);
    return result;
  }));
  mocks.read.mockImplementation(async (table, filters) => {
    expect(table).toBe('reader_progress');
    expect(filters.get('source_id')).toBe(book);
    return {data: rows.get(rowKey(filters.get('user_id'), filters.get('section_id'), filters.get('layer'))) ?? null, error: null};
  });
  return {rows, deliver};
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  sessionStorage.clear();
  mocks.command.mockReset();
  mocks.read.mockReset();
  mocks.owner = 'owner';
  mocks.generation = 2;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('finishes an earlier section after navigating past an interrupted write', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {LemmaError} = await import('../../../src/data/api');
  const {rows, deliver} = progressServer();
  const barrier = async () => {throw new LemmaError('server', 'Connection interrupted.');};
  deliver.mockImplementationOnce(barrier).mockImplementationOnce(barrier);

  const earlierResult = Promise.allSettled([liveReader.saveProgress(book, earlier)]);
  await vi.advanceTimersByTimeAsync(0);
  await expect(liveReader.saveProgress(book, next)).resolves.toMatchObject({sectionId: next.sectionId, state: 'reading'});
  expect(rows.has('owner/earlier/original')).toBe(false);

  window.dispatchEvent(new Event('online'));
  await expect(earlierResult).resolves.toEqual([{status: 'fulfilled', value: finished}]);
  expect(rows.get('owner/earlier/original')).toMatchObject({status: 'done', seconds_read: 7, version: 1});
  const earlierCommands = mocks.command.mock.calls.map(([command]) => command).filter(command => command.target.section_id === earlier.sectionId);
  expect(earlierCommands).toHaveLength(3);
  expect(new Set(earlierCommands.map(command => command.operationId)).size).toBe(1);
});

it('restores issued and queued progress after reloading before the first response', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {rows, deliver} = progressServer();
  deliver.mockImplementationOnce(async (command, commit) => {
    expect(readPendingProgress(mocks.owner, book)[0]?.issued?.operationId).toBe(command.operationId);
    commit();
    // The reloaded document never receives the first command's response.
    return new Promise<ReaderReceipt>(() => {});
  });

  void liveReader.saveProgress(book, {...earlier, finished: false});
  await vi.advanceTimersByTimeAsync(0);
  const command = mocks.command.mock.calls[0][0];
  void liveReader.saveProgress(book, {...earlier, seconds: 4});
  expect(readPendingProgress(mocks.owner, book)).toMatchObject([
    {issued: {operationId: command.operationId, state: 'reading', seconds: 7, expectedVersion: 0}},
    {change: {finished: true, seconds: 4}},
  ]);

  vi.resetModules();
  const reopened = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const publish = vi.fn();
  await reopened.resumeProgress(book, publish);
  expect(mocks.command.mock.calls[1][0]).toEqual(command);
  expect(rows.get('owner/earlier/original')).toMatchObject({status: 'done', seconds_read: 11, version: 2});
  expect(publish).toHaveBeenCalledExactlyOnceWith({...finished, seconds: 11});
  expect(readPendingProgress(mocks.owner, book)).toEqual([]);
});

it('stops a suspended write when another account opens the book', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {LemmaError} = await import('../../../src/data/api');
  const {rows, deliver} = progressServer();
  deliver.mockImplementationOnce(async () => {throw new LemmaError('offline', 'Offline.');});

  const oldAccount = Promise.allSettled([liveReader.saveProgress(book, earlier)]);
  await vi.advanceTimersByTimeAsync(0);
  mocks.owner = 'other-owner';
  mocks.generation++;
  mocks.accountChanged();

  const publish = vi.fn();
  await liveReader.resumeProgress(book, publish);
  await expect(oldAccount).resolves.toMatchObject([{status: 'rejected', reason: {code: 'auth'}}]);
  expect(mocks.command).toHaveBeenCalledTimes(1);
  expect(publish).not.toHaveBeenCalled();
  expect(readPendingProgress('other-owner', book)).toEqual([]);
  expect(readPendingProgress('owner', book)).toHaveLength(1);

  mocks.owner = 'owner';
  mocks.generation++;
  mocks.accountChanged();
  await liveReader.resumeProgress(book, publish);
  expect(publish).toHaveBeenCalledExactlyOnceWith(finished);
  expect(rows.get('owner/earlier/original')).toMatchObject({status: 'done', seconds_read: 7});
  expect(rows.has('other-owner/earlier/original')).toBe(false);
});
