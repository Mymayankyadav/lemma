import {describe, expect, it, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: () => ({}), McpServer: class {}, createMcpHandler: () => ({}), z: {}}));
import {quickCaptureFile, readQuickCaptures, resolveQuickCapture} from '../../../supabase/functions/mcp/tools/quick-captures';
import {edit} from '../../../supabase/functions/mcp/tools/control';
import {INSTRUCTIONS} from '../../../supabase/functions/mcp/rules';

// N303 (Owner): the agent lists quick captures, opens their files and records what each became.
const owner = '11111111-1111-4111-8111-111111111111';
const capture = '22222222-2222-4222-8222-222222222222';
const photo = '33333333-3333-4333-8333-333333333333';
const pdf = '44444444-4444-4444-8444-444444444444';
const row = {id: capture, body: 'Whiteboard from the seminar', status: 'open', outcome: null, version: 1, created_at: '2026-12-02T06:00:00Z', resolved_at: null,
  attachments: [{id: photo, name: 'board.jpg', mime: 'image/jpeg', bytes: 4}, {id: pdf, name: 'notes.pdf', mime: 'application/pdf', bytes: 9_000_000}]};

function fakeDb() {
  const calls: {filters: [string, unknown][]; order?: unknown; limit?: number; rpc?: [string, Record<string, unknown>]}[] = [];
  const signed: string[] = [], downloaded: string[] = [];
  const db = {
    from(table: string) {
      expect(table).toBe('quick_captures');
      const call: (typeof calls)[number] = {filters: []};
      calls.push(call);
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {call.filters.push([column, value]); return query;},
        order(column: string, options: unknown) {call.order = [column, options]; return query;},
        limit(count: number) {call.limit = count; return Promise.resolve({data: [row], error: null, count: 1});},
        maybeSingle: () => Promise.resolve({data: {attachments: row.attachments}, error: null}),
      };
      return query;
    },
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({filters: [], rpc: [fn, args]});
      return Promise.resolve({data: {status: args.p_status, outcome: args.p_outcome, version: 2}, error: null});
    },
    storage: {from(bucket: string) {
      expect(bucket).toBe('quick-captures');
      return {
        createSignedUrl: (path: string) => {signed.push(path); return Promise.resolve({data: {signedUrl: 'https://files.example/' + path}, error: null});},
        download: (path: string) => {downloaded.push(path); return Promise.resolve({data: {arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer}, error: null});},
      };
    }},
  };
  return {db, calls, signed, downloaded, context: {db: db as never, userId: owner}};
}

describe('N303 · quick captures through the MCP', () => {
  it('lists the owner’s open captures oldest first with short-lived links and how to open each file', async () => {
    const fake = fakeDb();
    const result = JSON.parse(await readQuickCaptures(fake.context, {}));
    expect(fake.calls[0].filters).toEqual([['user_id', owner], ['status', 'open']]);
    expect(fake.calls[0].order).toEqual(['created_at', {ascending: true}]);
    expect(result.total).toBe(1);
    expect(result.captures[0]).toMatchObject({id: capture, text: 'Whiteboard from the seminar', status: 'open', version: 1});
    expect(result.captures[0].files.map((file: {url: string}) => file.url)).toEqual([`https://files.example/${owner}/${photo}`, `https://files.example/${owner}/${pdf}`]);
    expect(result.captures[0].files[0].open).toBe(`get(what=quick_capture_file, id=${capture}.${photo})`);
    expect(result.next).toMatch(/capture:<id>/);
    await expect(readQuickCaptures(fake.context, {status: 'everything'})).rejects.toThrow(/status/);
  });

  it('opens a photo inline and gives a link for a large PDF, only for the owner’s capture', async () => {
    const fake = fakeDb();
    const image = await quickCaptureFile(fake.context, capture + '.' + photo);
    expect(image[1]).toEqual({type: 'image', mimeType: 'image/jpeg', data: '/9j/4A=='});
    expect(fake.downloaded).toEqual([owner + '/' + photo]);
    const document = await quickCaptureFile(fake.context, capture + '.' + pdf);
    expect(document[1]).toMatchObject({type: 'text'});
    expect((document[1] as {text: string}).text).toContain(`https://files.example/${owner}/${pdf}`);
    await expect(quickCaptureFile(fake.context, capture)).rejects.toThrow(/<capture id>\.<file id>/);
    await expect(quickCaptureFile(fake.context, capture + '.' + capture)).rejects.toThrow(/not found/);
  });

  it('records the outcome through the owner-bound RPC, from edit target capture:<id>', async () => {
    const fake = fakeDb();
    const text = await edit({...fake.context, batch: []}, {target: 'capture:' + capture, set: {status: 'done', outcome: 'Task: email the seminar notes'}});
    expect(text).toContain('done');
    expect(fake.calls.at(-1)?.rpc).toEqual(['quick_capture_resolve', {p_owner: owner, p_id: capture, p_status: 'done',
      p_outcome: 'Task: email the seminar notes', p_expected_version: null}]);
    await expect(resolveQuickCapture(fake.context, {target: 'capture:' + capture, set: {status: 'archived'}})).rejects.toThrow(/status/);
    await expect(resolveQuickCapture(fake.context, {target: 'capture:' + capture, set: {body: 'x'}})).rejects.toThrow(/Valid fields/);
    await expect(resolveQuickCapture(fake.context, {target: 'capture:nope', set: {}})).rejects.toThrow(/capture:<id>/);
  });

  it('tells the model where quick captures are and how to close them', () => {
    expect(INSTRUCTIONS).toContain('get(what=quick_captures)');
    expect(INSTRUCTIONS).toContain('quick_capture_file');
    expect(INSTRUCTIONS).toContain('capture:<id>');
  });
});
