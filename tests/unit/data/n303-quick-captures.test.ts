import {afterEach, describe, expect, it} from 'vitest';
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo';
import {
  attachmentSummary, quickCaptureFromRow, quickCaptureId, quickCaptureName, quickCaptureProblem, QUICK_CAPTURE_FILE_BYTES, validateDraft,
} from '../../../src/data/quick-captures/model';
import {captureMenuItems} from '../../../src/app/v7/captureMenuModel';

// N303 (Owner): Quick capture keeps text, photos and files as they are for an agent to sort later.
const blob = (bytes: number, type = 'image/jpeg') => new Blob([new Uint8Array(bytes)], {type});

describe('N303 · quick capture drafts', () => {
  it('needs text or a file, and keeps within the limits the database enforces', () => {
    expect(quickCaptureProblem('', [])).toMatch(/Type something/);
    expect(quickCaptureProblem('  ', [])).toMatch(/Type something/);
    expect(quickCaptureProblem('Buy milk', [])).toBe('');
    expect(quickCaptureProblem('', [{file: blob(10), name: 'Photo'}])).toBe('');
    expect(quickCaptureProblem('x'.repeat(4001), [])).toMatch(/4,000/);
    expect(quickCaptureProblem('', Array.from({length: 11}, () => ({file: blob(1), name: 'a'})))).toMatch(/up to 10/);
    expect(quickCaptureProblem('', [{file: {size: QUICK_CAPTURE_FILE_BYTES + 1} as Blob, name: 'scan.pdf'}])).toBe('scan.pdf is larger than 25 MB.');
    expect(quickCaptureProblem('', [{file: blob(0), name: 'empty'}])).toMatch(/empty file/);
  });
  it('names files without folders and gives a camera shot a name', () => {
    expect(quickCaptureName('C:\\Users\\me\\receipt.png', 'image/png')).toBe('receipt.png');
    expect(quickCaptureName('', 'image/jpeg')).toBe('Photo');
    expect(quickCaptureName('', 'application/pdf')).toBe('File');
    expect(quickCaptureName('a'.repeat(300), 'text/plain')).toHaveLength(200);
  });
  it('makes UUIDs the server accepts and rejects a draft with a bad or repeated file id', () => {
    const id = quickCaptureId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const file = {id: quickCaptureId(), file: blob(3), name: 'a.jpg'};
    expect(() => validateDraft({id, body: '', files: [file]})).not.toThrow();
    expect(() => validateDraft({id, body: '', files: [file, file]})).toThrow(/Invalid quick capture file/);
    expect(() => validateDraft({id: 'nope', body: 'x', files: []})).toThrow(/id/);
  });
  it('reads rows and summarises their files', () => {
    const capture = quickCaptureFromRow({id: 'c', body: 'Rudin 4.2', status: 'open', version: 1, created_at: '2026-12-02T06:00:00Z',
      attachments: [{id: 'f', name: 'page.jpg', mime: 'image/jpeg', bytes: 10}, {id: 'g', name: 'notes.pdf', mime: 'application/pdf', bytes: 20}, {broken: true}]});
    expect(capture.attachments.map(file => file.name)).toEqual(['page.jpg', 'notes.pdf']);
    expect(attachmentSummary(capture.attachments)).toBe('1 photo, 1 file');
    expect(attachmentSummary([{mime: 'image/png'}, {mime: 'image/png'}])).toBe('2 photos');
    expect(() => quickCaptureFromRow({id: 'c', body: 'x', status: 'lost', version: 1, created_at: 'x'})).toThrow();
  });
});

describe('N303 · demo quick captures', () => {
  afterEach(() => sessionStorage.clear());
  it('saves once per id, lists the open ones newest first and discards', async () => {
    const api = createDemoQuickCaptureApi();
    const first = await api.save({id: quickCaptureId(), body: 'Call the bank', files: []});
    const photo = {id: quickCaptureId(), file: blob(5), name: 'board.jpg'};
    const second = await api.save({id: quickCaptureId(), body: '', files: [photo]});
    expect(second.attachments).toEqual([{id: photo.id, name: 'board.jpg', mime: 'image/jpeg', bytes: 5}]);
    expect((await api.save({id: second.id, body: 'changed', files: []})).body).toBe('');
    const open = await api.listOpen(5);
    expect(open.total).toBe(2);
    expect(open.items.map(item => item.id)).toEqual([second.id, first.id]);
    await api.discard(first.id);
    expect((await api.listOpen()).items.map(item => item.id)).toEqual([second.id]);
    await expect(api.save({id: quickCaptureId(), body: ' ', files: []})).rejects.toThrow(/Type something/);
  });
});

describe('N303 · the + menu starts with Quick capture', () => {
  it('puts Quick capture first when it is offered', () => {
    expect(captureMenuItems({money: false, supplies: false, quick: true}).map(item => item.id)).toEqual(['quick', 'task', 'block', 'card', 'thought']);
    expect(captureMenuItems({money: true, supplies: false, quick: true})[0]).toEqual({id: 'quick', label: 'Quick capture'});
  });
});
