import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {ReaderCommand, ReaderPosition, ReaderReceipt} from '../../../src/data/reader';
import type {ReadingPosition} from '../../../src/features/reader/shared/readingModel';
import {acknowledgePosition, cachePendingPosition, pendingReadingPosition} from '../../../src/features/reader/shared/positionCache';

type PositionCommand = Extract<ReaderCommand, {resource: 'reader_positions'}>;
const mocks = vi.hoisted(() => ({
  command: vi.fn<(command: PositionCommand) => Promise<ReaderReceipt>>(),
  read: vi.fn<(book: string) => Promise<ReaderPosition | null>>(),
  journal: vi.fn<() => Promise<{data: {actions: {created_at: string}}; error: null}>>(),
}));
vi.mock('../../../src/data', () => ({getApi: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({
  authGeneration: () => 2, authOwner: () => 'owner', authSignedOut: () => false, onAccountChange: () => {},
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/reader', () => ({reader: {command: mocks.command, readPosition: mocks.read}}));
vi.mock('../../../src/reader/doc', () => ({parseReaderDocument: vi.fn(), parseReaderPdf: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  expect(table).toBe('action_changes');
  const query = {select: () => query, eq: () => query, order: () => query, limit: () => query, maybeSingle: mocks.journal};
  return query;
}})}));

const pending: ReadingPosition = {sectionId: 'local-section', layer: 'original',
  anchor: {block: 'paragraph', offset: .4, fraction: .4, quote: {exact: 'Saved words', prefix: '', suffix: ''}}, updatedAt: 2000};
let row: ReaderPosition;
let journalAt: number;

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  localStorage.clear();
  row = {id: 'position', source_id: 'book', section_id: 'server-section', layer: 'original', anchor: null, version: 1};
  journalAt = 1000;
  mocks.read.mockReset().mockImplementation(async () => row);
  mocks.journal.mockReset().mockImplementation(async () => ({data: {actions: {created_at: new Date(journalAt).toISOString()}}, error: null}));
  mocks.command.mockReset().mockImplementation(async command => {
    expect(command.expectedVersion).toBe(row.version);
    row = {...row, ...command.patch, version: row.version + 1};
    journalAt = 3000;
    return {status: 'ok', operationId: command.operationId, actionNo: row.version, changed: [{id: row.id, version: row.version}]};
  });
});
afterEach(() => vi.restoreAllMocks());

it('replays a pending position after reopening without replacing its observation timestamp', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  cachePendingPosition('owner', 'book', pending);
  const commit = mocks.command.getMockImplementation()!;
  mocks.command.mockImplementation(async command => {
    expect(pendingReadingPosition('owner', 'book', null)).toEqual(pending);
    return commit(command);
  });
  await liveReader.resumePosition('book');
  expect(mocks.command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    resource: 'reader_positions', patch: {section_id: pending.sectionId, layer: pending.layer, anchor: pending.anchor.quote},
  }));
  expect(row.section_id).toBe(pending.sectionId);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('retains a failed replay and lets a newer device win when that replay is retried', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const {LemmaError} = await import('../../../src/data/api');
  cachePendingPosition('owner', 'book', pending);
  mocks.command.mockRejectedValue(new LemmaError('server', 'Temporary connection failure.'));
  await expect(liveReader.resumePosition('book')).rejects.toMatchObject({code: 'server'});
  expect(pendingReadingPosition('owner', 'book', null)).toEqual(pending);
  expect(mocks.command).toHaveBeenCalledTimes(2);

  row = {...row, section_id: 'phone-section', version: 3};
  journalAt = 2500;
  await expect(liveReader.resumePosition('book')).resolves.toMatchObject({sectionId: 'phone-section', updatedAt: 2500});
  expect(row.section_id).toBe('phone-section');
  expect(mocks.command).toHaveBeenCalledTimes(2);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('does not replay an older observation over a version this tab already wrote', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  await liveReader.savePosition('book', pending);
  cachePendingPosition('owner', 'book', {...pending, sectionId: 'older-section', updatedAt: 1500});
  await expect(liveReader.resumePosition('book')).resolves.toEqual(pending);
  expect(mocks.command).toHaveBeenCalledTimes(1);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('submits the other tab\'s newer pending position when an older tab retries', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const newer = {...pending, sectionId: 'other-tab-section', updatedAt: 2500};
  cachePendingPosition('owner', 'book', pending);
  cachePendingPosition('owner', 'book', newer);
  cachePendingPosition('owner', 'book', pending);
  acknowledgePosition('owner', 'book', pending);
  expect(pendingReadingPosition('owner', 'book', null)).toEqual(newer);

  await expect(liveReader.savePosition('book', pending)).resolves.toEqual(newer);
  expect(row.section_id).toBe(newer.sectionId);
  expect(mocks.command).toHaveBeenCalledTimes(1);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('does not acknowledge a different position recorded within the same millisecond', () => {
  const other = {...pending, sectionId: 'other-tab-section'};
  cachePendingPosition('owner', 'book', pending);
  cachePendingPosition('owner', 'book', other);
  acknowledgePosition('owner', 'book', pending);
  expect(pendingReadingPosition('owner', 'book', null)).toEqual(other);
});

it('sends the last pending observation when two writes share a timestamp before dispatch', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  const other = {...pending, sectionId: 'same-ms-other'};
  const first = liveReader.savePosition('book', pending);
  const second = liveReader.savePosition('book', other);
  await expect(first).resolves.toEqual(other);
  await second;
  expect(row.section_id).toBe(other.sectionId);
  expect(mocks.command).toHaveBeenCalledTimes(1);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('sends a distinct pending observation even when its time matches the last successful write', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  await liveReader.savePosition('book', pending);
  const other = {...pending, sectionId: 'same-ms-other'};
  await liveReader.savePosition('book', other);
  expect(row.section_id).toBe(other.sectionId);
  expect(mocks.command).toHaveBeenCalledTimes(2);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('does not turn a server-only restoration into a new write', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  await expect(liveReader.resumePosition('book')).resolves.toBeNull();
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.command).not.toHaveBeenCalled();
});
