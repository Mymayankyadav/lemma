import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import type {ReaderCommand, ReaderProgress, ReaderReceipt} from '../../../src/data/reader';
import {readPendingProgress} from '../../../src/features/reader/shared/positionCache';

type ProgressCommand = Extract<ReaderCommand, {resource: 'reader_progress'}>;

const mocks = vi.hoisted(() => ({
  command: vi.fn<(command: ProgressCommand) => Promise<ReaderReceipt>>(),
  read: vi.fn<(table: string, filters: Map<string, string | number>) => Promise<{data: ReaderProgress | {status: string} | null; error: null}>>(),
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
        const filters = new Map<string, string | number>();
        const query = {
          eq: (column: string, value: string | number) => {filters.set(column, value); return query;},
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
  const requests = new Map<string, string>();
  const rowKey = (owner: unknown, section: unknown, layer: unknown) => [owner, section, layer].join('/');
  const deliver = vi.fn(async (_command: ProgressCommand, commit: () => ReaderReceipt) => commit());
  mocks.command.mockImplementation(command => deliver(command, () => {
    const receiptKey = [mocks.owner, command.operationId].join('/');
    const priorReceipt = receipts.get(receiptKey);
    if (priorReceipt) return requests.get(receiptKey) === JSON.stringify(command) ? priorReceipt : {
      status: 'conflict', operationId: command.operationId, actionNo: null, changed: [],
      conflict: {reason: 'operationId reused with a different payload'},
    };
    const {source_id, section_id, layer} = command.target;
    const key = rowKey(mocks.owner, section_id, layer);
    const previous = rows.get(key);
    const version = (previous?.version ?? 0) + 1;
    requests.set(receiptKey, JSON.stringify(command));
    if (command.expectedVersion !== version - 1) {
      const conflict: ReaderReceipt = {status: 'conflict', operationId: command.operationId, actionNo: null, changed: [],
        conflict: {currentVersion: version - 1}};
      receipts.set(receiptKey, conflict);
      return conflict;
    }
    const id = previous?.id ?? section_id;
    rows.set(key, {id, source_id, section_id, layer, version, status: command.patch.status, seconds_read: command.patch.seconds_read ?? 0});
    const receipt = {status: 'ok', operationId: command.operationId, actionNo: receipts.size + 1, changed: [{id, version}]} as const;
    const result: ReaderReceipt = {...receipt, changed: [...receipt.changed]};
    receipts.set(receiptKey, result);
    return result;
  }));
  mocks.read.mockImplementation(async (table, filters) => {
    if (table === 'command_receipts') {
      expect(filters.get('user_id')).toBe(mocks.owner);
      expect(filters.get('resource')).toBe('reader_progress');
      expect(filters.get('trusted_writer_version')).toBe(1);
      const receipt = receipts.get([filters.get('user_id'), filters.get('operation_id')].join('/'));
      return {data: receipt ? {status: receipt.status} : null, error: null};
    }
    expect(table).toBe('reader_progress');
    expect(filters.get('source_id')).toBe(book);
    return {data: rows.get(rowKey(filters.get('user_id'), filters.get('section_id'), filters.get('layer'))) ?? null, error: null};
  });
  return {rows, deliver};
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  sessionStorage.clear();
  localStorage.clear();
  mocks.command.mockReset();
  mocks.read.mockReset();
  mocks.owner = 'owner';
  mocks.generation = 2;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

it('counts an unissued intent once when a duplicate tab inherits its session storage', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {rows} = progressServer();
  let release!: (value: {data: null; error: null}) => void;
  mocks.read.mockImplementationOnce(() => new Promise(resolve => {release = resolve;}));
  const first = liveReader.saveProgress(book, {...earlier, seconds: 17});
  const key = 'lemma.reader.progress.owner.book';
  const duplicate = JSON.stringify(readPendingProgress('owner', book));
  const [intent] = readPendingProgress('owner', book);
  expect(intent.operationId).toMatch(/^[0-9a-f-]{36}$/);
  expect(intent.issued).toBeUndefined();
  await vi.advanceTimersByTimeAsync(0);
  release({data: null, error: null});
  await first;

  sessionStorage.setItem(key, duplicate);
  vi.resetModules();
  const copied = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const publish = vi.fn();
  await copied.resumeProgress(book, publish);
  expect(rows.get('owner/earlier/original')).toMatchObject({seconds_read: 17, version: 1});
  expect(publish).toHaveBeenCalledExactlyOnceWith({...finished, seconds: 17});
  expect(mocks.command.mock.calls.map(([command]) => command.operationId)).toEqual([intent.operationId, intent.operationId]);
});

it('gives copied intents the same successor after a stored version conflict', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {rows} = progressServer();
  rows.set('owner/earlier/original', {id: 'earlier', source_id: book, section_id: 'earlier', layer: 'original',
    status: 'reading', seconds_read: 5, version: 1});
  mocks.read.mockResolvedValueOnce({data: null, error: null});
  const first = liveReader.saveProgress(book, {...earlier, seconds: 17});
  const key = 'lemma.reader.progress.owner.book';
  const duplicate = JSON.stringify(readPendingProgress('owner', book));
  await first;
  const [initial, successor] = mocks.command.mock.calls.map(([command]) => command.operationId);
  expect(initial).not.toBe(successor);

  sessionStorage.setItem(key, duplicate);
  vi.resetModules();
  const copied = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const publish = vi.fn();
  await copied.resumeProgress(book, publish);
  expect(rows.get('owner/earlier/original')).toMatchObject({seconds_read: 22, version: 2});
  expect(publish).toHaveBeenCalledExactlyOnceWith({...finished, seconds: 22});
  expect(mocks.command.mock.calls.map(([command]) => command.operationId)).toEqual([initial, successor, initial, successor]);
});

it('recovers completion and elapsed time in a new tab when the first progress read never returned', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {rows} = progressServer();
  mocks.read.mockImplementationOnce(() => new Promise(() => {}));
  void liveReader.saveProgress(book, earlier);
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.command).not.toHaveBeenCalled();
  expect(readPendingProgress('owner', book)).toMatchObject([{change: earlier}]);

  // Closing a tab loses sessionStorage and the JS runtime, but not localStorage.
  sessionStorage.clear();
  vi.resetModules();
  const reopened = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const publish = vi.fn();
  await reopened.resumeProgress(book, publish);
  await reopened.resumeProgress(book, publish);
  expect(publish).toHaveBeenCalledExactlyOnceWith(finished);
  expect(rows.get('owner/earlier/original')).toMatchObject({status: 'done', seconds_read: 7, version: 1});
  expect(readPendingProgress('owner', book)).toEqual([]);
});

it('preserves independent tab intents when one tab stages and acknowledges an older queue', async () => {
  const first = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  vi.resetModules();
  const second = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const {rows, deliver} = progressServer();
  let release!: (value: {data: null; error: null}) => void;
  mocks.read.mockImplementationOnce(() => new Promise(resolve => {release = resolve;}));
  const oldWrite = first.saveProgress(book, earlier);
  await vi.advanceTimersByTimeAsync(0);
  deliver.mockImplementationOnce(async () => new Promise(() => {}));
  void second.saveProgress(book, next);
  await vi.advanceTimersByTimeAsync(0);
  expect(readPendingProgress('owner', book)).toHaveLength(2);

  release({data: null, error: null});
  await oldWrite;
  // Only the acknowledged intent disappears; the other tab's issued one stays.
  expect(readPendingProgress('owner', book)).toMatchObject([{change: next, issued: {seconds: 3}}]);
  sessionStorage.clear();
  // An already loaded module must discover durable work created by another tab.
  const publish = vi.fn();
  await first.resumeProgress(book, publish);
  expect(rows.get('owner/earlier/original')).toMatchObject({seconds_read: 7, version: 1});
  expect(rows.get('owner/next/explained')).toMatchObject({seconds_read: 3, version: 1});
  expect(readPendingProgress('owner', book)).toEqual([]);
});

it('prefers a durable retry envelope to an older legacy tab copy of the same intent', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {rows, deliver} = progressServer();
  rows.set('owner/earlier/original', {id: 'earlier', source_id: book, section_id: 'earlier', layer: 'original',
    status: 'reading', seconds_read: 5, version: 1});
  mocks.read.mockResolvedValueOnce({data: null, error: null});
  const key = 'lemma.reader.progress.owner.book';
  deliver.mockImplementationOnce(async (_command, commit) => commit())
    .mockImplementationOnce(async (_command, commit) => {commit(); return new Promise(() => {});});
  void liveReader.saveProgress(book, {...earlier, seconds: 17});
  const legacy = JSON.stringify(readPendingProgress('owner', book).map(({intentId: _intent, ...write}) => write));
  await vi.waitFor(() => expect(mocks.command).toHaveBeenCalledTimes(2));
  const [initial, successor] = mocks.command.mock.calls.map(([command]) => command.operationId);
  expect(readPendingProgress('owner', book)[0]).toMatchObject({intentId: initial, operationId: successor, issued: {operationId: successor}});

  sessionStorage.setItem(key, legacy);
  vi.resetModules();
  const reopened = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await reopened.resumeProgress(book, vi.fn());
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(mocks.command.mock.calls.map(([command]) => command.operationId)).toEqual([initial, successor, successor]);
  expect(rows.get('owner/earlier/original')).toMatchObject({seconds_read: 22, version: 2});
  expect(readPendingProgress('owner', book)).toEqual([]);
});
