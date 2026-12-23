import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import type {ReaderCommand, ReaderPosition, ReaderReceipt} from '../../../src/data/reader';
import type {ReadingPosition} from '../../../src/features/reader/shared/readingModel';
import {
  acknowledgePosition, cachePendingPosition, pendingReadingPosition, positionOperationId, positionObservationTime, positionPdfOffset, positionOriginalText,
} from '../../../src/features/reader/shared/positionCache';
import {nextReadingObservationTime} from '../../../src/features/reader/shared/readingPosition';

type PositionCommand = Extract<ReaderCommand, {resource: 'reader_positions'}>;
const mocks = vi.hoisted(() => ({
  command: vi.fn<(command: PositionCommand) => Promise<ReaderReceipt>>(),
  read: vi.fn<(book: string) => Promise<ReaderPosition | null>>(),
  journal: vi.fn<() => Promise<{data: {action_number: string; actions: {created_at: string; undoes: number | null}}; error: null}>>(),
  receipt: vi.fn<(filters: Map<string, string | number>, contains: unknown) => Promise<{data: {operation_id: string} | null; error: null}>>(),
}));
vi.mock('../../../src/data', () => ({getApi: vi.fn()}));
vi.mock('../../../src/data/authBoundary', () => ({
  authGeneration: () => 2, authOwner: () => 'owner', authSignedOut: () => false, onAccountChange: () => {},
}));
vi.mock('../../../src/data/deviceSession', () => ({readDeviceSession: () => null}));
vi.mock('../../../src/data/reader', () => ({reader: {command: mocks.command, readPosition: mocks.read,
  readBook: async (id: string) => ({source_id: id, title: 'Scanned book', page_count: 1, structure_version: 1}),
  listSections: async () => ({rows: [{id: 'local-section', parent_id: null, ord: 1, kind: 'section', title: 'Scan', minutes: {}}], nextOffset: null}),
  listProgress: async () => ({rows: [], nextOffset: null}),
}}));
vi.mock('../../../src/reader/doc', () => ({parseReaderDocument: vi.fn(), parseReaderPdf: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  expect(['action_changes', 'command_receipts', 'sources']).toContain(table);
  const filters = new Map<string, string | number>();
  let contains: unknown;
  const query = {select: () => query, eq: (key: string, value: string | number) => {filters.set(key, value); return query;},
    order: () => query, limit: () => query, contains: (_key: string, value: unknown) => {contains = value; return query;},
    maybeSingle: () => table === 'sources' ? Promise.resolve({data: {filename: 'tall-scan.pdf', storage_path: 'owner/tall-scan.pdf',
      outline: [], has_text: false, projects: null}, error: null}) : table === 'action_changes' ? mocks.journal() : mocks.receipt(filters, contains)};
  return query;
}})}));

const pending: ReadingPosition = {sectionId: 'local-section', layer: 'original',
  anchor: {block: 'paragraph', offset: .4, fraction: .4, quote: {exact: 'Saved words', prefix: '', suffix: ''}}, updatedAt: 2000};
let row: ReaderPosition;
let journalAt: number;
let actionNumber: string;
let undoes: number | null;
const receipts = new Map<string, string>();

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  localStorage.clear();
  row = {id: 'position', source_id: 'book', section_id: 'server-section', layer: 'original', anchor: null, version: 1};
  journalAt = 1000;
  actionNumber = '1';
  undoes = null;
  receipts.clear();
  mocks.read.mockReset().mockImplementation(async () => row);
  mocks.journal.mockReset().mockImplementation(async () => ({data: {
    action_number: actionNumber, actions: {created_at: new Date(journalAt).toISOString(), undoes},
  }, error: null}));
  mocks.receipt.mockReset().mockImplementation(async (filters, contains) => {
    expect(filters.get('user_id')).toBe('owner');
    expect(filters.get('resource')).toBe('reader_positions');
    expect(filters.get('trusted_writer_version')).toBe(1);
    expect(contains).toEqual({status: 'ok', changed: [{id: row.id, version: row.version}]});
    const operationId = receipts.get(String(filters.get('result->>actionNo') ?? row.version));
    return {data: operationId ? {operation_id: operationId} : null, error: null};
  });
  mocks.command.mockReset().mockImplementation(async command => {
    expect(command.expectedVersion).toBe(row.version);
    row = {...row, ...command.patch, version: row.version + 1};
    journalAt = 3000;
    actionNumber = String(row.version);
    receipts.set(actionNumber, command.operationId);
    return {status: 'ok', operationId: command.operationId, actionNo: row.version, changed: [{id: row.id, version: row.version}]};
  });
});
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});

it('encodes the observation in a UUIDv7 while leaving each command unique', () => {
  const at = Date.parse('2026-12-06T13:00:00Z');
  const first = positionOperationId(at), next = positionOperationId(at);
  expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(first).not.toBe(next);
  expect(positionObservationTime(first)).toBe(at);
  expect(positionObservationTime(crypto.randomUUID())).toBeNull();
  expect(() => positionOperationId(Infinity)).toThrow(RangeError);
});

it('preserves scanned PDF offsets in marked UUIDv8 receipts without confusing legacy IDs', () => {
  const at = Date.parse('2026-12-06T13:00:00Z');
  for (const offset of [0, .4, 1]) {
    const id = positionOperationId(at, offset);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{9}a33$/);
    expect(positionObservationTime(id)).toBe(at);
    expect(Math.abs(positionPdfOffset(id)! - offset)).toBeLessThanOrEqual(1 / 8190);
    expect(positionOperationId(at, offset)).not.toBe(id);
  }
  expect(positionPdfOffset(positionOperationId(at))).toBeNull();
  expect(positionPdfOffset(crypto.randomUUID())).toBeNull();
  const unmarked = positionOperationId(at, .4).slice(0, -3) + '000';
  expect(positionPdfOffset(unmarked)).toBeNull();
  expect(positionObservationTime(unmarked)).toBeNull();
  expect(() => positionOperationId(at, Infinity)).toThrow(RangeError);
  expect(() => positionOperationId(at, -1)).toThrow(RangeError);
});

it('reads the PDF page and within-page offset from the trusted receipt on another device', async () => {
  const first = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await first.savePosition('book', {...pending, anchor: {...pending.anchor, page: 3, pdfOffset: .514}});
  expect(row.anchor).toEqual({exact: '', prefix: '', suffix: '', page: 3});
  vi.resetModules();
  const next = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const restored = await next.savePosition('book', {...pending, updatedAt: 1500});
  expect(restored?.anchor.page).toBe(3);
  expect(Math.abs(restored!.anchor.pdfOffset! - .514)).toBeLessThanOrEqual(1 / 8190);
  expect(restored?.updatedAt).toBe(pending.updatedAt);
  expect(mocks.command).toHaveBeenCalledTimes(1);
});

it('distinguishes Original text receipts from PDF offsets and legacy position IDs', () => {
  const id = positionOperationId(pending.updatedAt, undefined, true);
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{9}b33$/);
  expect(positionOriginalText(id)).toBe(true);
  expect(positionObservationTime(id)).toBe(pending.updatedAt);
  expect(positionPdfOffset(id)).toBeNull();
  expect(positionOperationId(pending.updatedAt, undefined, true)).not.toBe(id);
  expect(positionOriginalText(positionOperationId(pending.updatedAt))).toBe(false);
  expect(positionOriginalText(positionOperationId(pending.updatedAt, .4))).toBe(false);
  expect(positionOriginalText(crypto.randomUUID())).toBe(false);
  expect(() => positionOperationId(pending.updatedAt, .4, true)).toThrow(RangeError);
});

it('restores the Original text pane and its unchanged quote on another device and after source undo', async () => {
  const first = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const position = {...pending, layer: 'crash' as const, anchor: {...pending.anchor, originalText: true}};
  await first.savePosition('book', position);
  expect(row.anchor).toEqual(pending.anchor.quote);
  expect(row.layer).toBe('crash');
  vi.resetModules();
  const second = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  expect((await second.book('book'))?.position).toMatchObject({layer: 'crash', updatedAt: pending.updatedAt,
    anchor: {originalText: true, quote: pending.anchor.quote}});
  journalAt = 4000;
  actionNumber = '5';
  undoes = 4;
  expect((await second.book('book'))?.position).toMatchObject({layer: 'crash', updatedAt: 4000,
    anchor: {originalText: true, quote: pending.anchor.quote}});
  expect(mocks.command).toHaveBeenCalledTimes(1);
});

it('accepts subsequent reading on a slower device after it has opened the faster device position', async () => {
  const phone = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await phone.savePosition('book', {...pending, sectionId: 'fast-clock-phone', updatedAt: 160_000});
  vi.resetModules();
  const laptop = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  const observedAt = nextReadingObservationTime(160_000, 160_000, 105_000);
  await laptop.savePosition('book', {...pending, sectionId: 'later-reading-on-laptop', updatedAt: observedAt});
  expect(row.section_id).toBe('later-reading-on-laptop');
  expect(mocks.command).toHaveBeenCalledTimes(2);
  expect(positionObservationTime(mocks.command.mock.calls[1][0].operationId)).toBe(160_001);
});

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
  expect(new Set(mocks.command.mock.calls.map(([command]) => command.operationId)).size).toBe(1);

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

it('accepts the later device observation even when the earlier device committed after it', async () => {
  const phone = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await phone.savePosition('book', {...pending, sectionId: 'phone', updatedAt: 10_100});
  journalAt = 10_600;
  vi.resetModules();
  const laptop = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await laptop.savePosition('book', {...pending, sectionId: 'laptop', updatedAt: 10_350});
  expect(row.section_id).toBe('laptop');
  expect(mocks.command).toHaveBeenCalledTimes(2);
  expect(mocks.command.mock.calls.map(([command]) => positionObservationTime(command.operationId))).toEqual([10_100, 10_350]);
});

it('keeps the later device observation when the earlier observation arrives last', async () => {
  const laptop = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await laptop.savePosition('book', {...pending, sectionId: 'laptop', updatedAt: 10_350});
  journalAt = 10_850;
  vi.resetModules();
  const phone = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  await expect(phone.savePosition('book', {...pending, sectionId: 'phone', updatedAt: 10_100}))
    .resolves.toMatchObject({sectionId: 'laptop', updatedAt: 10_350});
  expect(row.section_id).toBe('laptop');
  expect(mocks.command).toHaveBeenCalledTimes(1);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();
});

it('uses the journal time for a legacy command receipt', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  journalAt = 2500;
  receipts.set(actionNumber, crypto.randomUUID());
  cachePendingPosition('owner', 'book', pending);
  await expect(liveReader.resumePosition('book')).resolves.toMatchObject({sectionId: 'server-section', updatedAt: 2500});
  expect(mocks.command).not.toHaveBeenCalled();
});

it('uses the latest undo action even when it restores a known row version', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  await liveReader.savePosition('book', pending);
  journalAt = 4000;
  actionNumber = '5';
  undoes = 4;
  cachePendingPosition('owner', 'book', {...pending, sectionId: 'old-offline', updatedAt: 3500});
  await expect(liveReader.resumePosition('book')).resolves.toMatchObject({sectionId: pending.sectionId, updatedAt: 4000});
  expect(mocks.command).toHaveBeenCalledTimes(1);
});

it('recovers the exact PDF offset after source undo and redo without reviving the original observation time', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  await liveReader.savePosition('book', {...pending, anchor: {block: null, offset: 0, fraction: 0, page: 1, pdfOffset: .6}});
  await liveReader.savePosition('book', {...pending, updatedAt: 2500,
    anchor: {block: null, offset: 0, fraction: 0, page: 1, pdfOffset: .8}});
  const restoredVersion = row.version;
  journalAt = 4000;
  actionNumber = '5';
  undoes = 4;
  cachePendingPosition('owner', 'book', {...pending, sectionId: 'old-offline', updatedAt: 3500});
  const saved = await liveReader.resumePosition('book');
  expect(saved).toMatchObject({updatedAt: 4000, anchor: {page: 1, pdfOffset: .8}});
  expect(row.version).toBe(restoredVersion);
  expect(mocks.command).toHaveBeenCalledTimes(2);
  expect(pendingReadingPosition('owner', 'book', null)).toBeNull();

  vi.resetModules();
  const secondDevice = (await import('../../../src/features/reader/shared/liveReader')).liveReader;
  expect((await secondDevice.book('book'))?.position).toMatchObject({updatedAt: 4000, anchor: {page: 1, pdfOffset: .8}});
  // Redo deletes the source again; undoing that redo restores the same snapshot.
  journalAt = 6000;
  actionNumber = '7';
  undoes = 6;
  expect((await secondDevice.book('book'))?.position).toMatchObject({updatedAt: 6000, anchor: {page: 1, pdfOffset: .8}});
  expect(mocks.receipt.mock.calls.at(-1)![0].has('result->>actionNo')).toBe(false);
  expect(mocks.command).toHaveBeenCalledTimes(2);
});

for (const legacy of [false, true]) it('keeps the restored PDF page and undo date with ' + (legacy ? 'a legacy' : 'no') + ' receipt', async () => {
  const {liveReader} = await import('../../../src/features/reader/shared/liveReader');
  row = {...row, section_id: 'local-section', anchor: {exact: '', prefix: '', suffix: '', page: 1}};
  if (legacy) receipts.set(String(row.version), crypto.randomUUID());
  journalAt = 4000;
  actionNumber = '5';
  undoes = 4;
  const restored = (await liveReader.book('book'))?.position;
  expect(restored).toMatchObject({updatedAt: 4000, anchor: {page: 1}});
  expect(restored?.anchor.pdfOffset).toBeUndefined();
  expect(mocks.command).not.toHaveBeenCalled();
});
