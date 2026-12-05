import {createClient, type Session, type SupabaseClient} from '@supabase/supabase-js';
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {reader, type ReaderCommand, type ReaderReceipt} from '../../../src/data/reader';
import {resolveFlags} from '../../../src/flags';

const owner = 'signed-in-owner';
const book = 'book-id';
const section = 'section-id';
const operationId = 'operation-id';
const transport = vi.fn<(request: Request) => Promise<Response>>();
let client: SupabaseClient;

vi.mock('../../../src/data/live/client', () => ({liveClient: () => client}));
vi.mock('../../../src/data/env', () => ({
  supabaseUrl: 'https://reader.test',
  supabasePublishableKey: 'test-public-key',
}));

const sessionFor = (id: string, token: string) => ({
  data: {session: {user: {id}, access_token: token} as Session},
  error: null,
});

beforeAll(() => {
  client = createClient('https://reader.test', 'test-public-key', {
    auth: {autoRefreshToken: false, persistSession: false, detectSessionInUrl: false},
    global: {fetch: (input, init) => transport(new Request(input, init))},
  });
  vi.spyOn(client.auth, 'getSession');
});

beforeEach(() => {
  transport.mockReset();
  transport.mockImplementation(async () => Response.json([]));
  vi.mocked(client.auth.getSession).mockReset().mockResolvedValue(sessionFor(owner, 'test-session'));
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => transport(new Request(input, init)));
  publishAuth({id: owner});
});

afterEach(() => vi.unstubAllGlobals());

describe('reader reads', () => {
  it('scopes every reader relation to the signed-in owner and supplies its book or passage filters', async () => {
    const reads = [
      [() => reader.listBooks(undefined, 'project-id'), 'reader_books', {project_id: 'eq.project-id'}],
      [() => reader.readBook(book), 'reader_books', {source_id: 'eq.' + book}],
      [() => reader.listSections(book), 'reader_sections', {source_id: 'eq.' + book, active: 'eq.true'}],
      [() => reader.readSection(book, section), 'reader_sections', {source_id: 'eq.' + book, id: 'eq.' + section}],
      [() => reader.listLayers(book, section), 'reader_layers', {source_id: 'eq.' + book, section_id: 'eq.' + section}],
      [() => reader.listMarks(book), 'reader_marks', {source_id: 'eq.' + book}],
      [() => reader.readPosition(book), 'reader_positions', {source_id: 'eq.' + book}],
      [() => reader.listProgress(book), 'reader_progress', {source_id: 'eq.' + book}],
      [() => reader.listFigures(book, section), 'reader_figures', {source_id: 'eq.' + book, section_id: 'eq.' + section}],
      [() => reader.listChecks(book), 'reader_checks', {source_id: 'eq.' + book}],
      [() => reader.listCheckAnswers(book, 'check-id'), 'reader_check_answers', {source_id: 'eq.' + book, check_id: 'eq.check-id'}],
      [() => reader.listPlans(book), 'reader_plans', {source_id: 'eq.' + book}],
      [() => reader.listTurns(book, section), 'reader_turns', {source_id: 'eq.' + book, section_id: 'eq.' + section}],
    ] as const;

    for (const [index, [run, resource, filters]] of reads.entries()) {
      await run();
      const request = transport.mock.calls[index][0];
      const url = new URL(request.url);
      expect(request.method).toBe('GET');
      expect(request.headers.get('Authorization')).toBe('Bearer test-session');
      expect(url.pathname).toBe('/rest/v1/' + resource);
      expect(url.searchParams.get('user_id')).toBe('eq.' + owner);
      expect(url.searchParams.get('select')).not.toMatch(/\*|user_id|tsv/);
      for (const [key, value] of Object.entries(filters)) expect(url.searchParams.get(key)).toBe(value);
    }
  });

  it('returns bounded pages in stable order and exposes a continuation only when an extra row exists', async () => {
    const rows = [{id: 'a', ord: 0}, {id: 'b', ord: 1}, {id: 'c', ord: 1}];
    transport.mockResolvedValueOnce(Response.json(rows)).mockResolvedValueOnce(Response.json([rows[2]]));
    expect(await reader.listSections(book, {offset: 10, limit: 2})).toEqual({rows: rows.slice(0, 2), nextOffset: 12});
    const url = new URL(transport.mock.calls[0][0].url);
    expect(url.searchParams.get('order')).toBe('ord.asc,id.asc');
    expect(url.searchParams.get('offset')).toBe('10');
    expect(url.searchParams.get('limit')).toBe('3');
    expect(await reader.listSections(book, {offset: 12, limit: 2})).toEqual({rows: [rows[2]], nextOffset: null});
    await expect(reader.listSections(book, {offset: -1})).rejects.toMatchObject({code: 'invalid'});
    await expect(reader.listSections(book, {limit: 501})).rejects.toMatchObject({code: 'invalid'});
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('returns no position for a book that has not been read', async () => {
    expect(await reader.readPosition(book)).toBeNull();
  });

  it('rejects reads after sign-out and discards a response when the account changes', async () => {
    transport.mockImplementationOnce(async () => {
      publishAuth({id: 'different-owner'});
      return Response.json([{id: 'old-owner-mark'}]);
    });
    await expect(reader.listMarks(book)).rejects.toMatchObject({code: 'auth'});
    publishAuth(null);
    await expect(reader.listMarks(book)).rejects.toMatchObject({code: 'auth'});
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('rejects a read if the account changes while the session lookup is pending', async () => {
    const started = Promise.withResolvers<void>();
    const session = Promise.withResolvers<ReturnType<typeof sessionFor>>();
    vi.mocked(client.auth.getSession).mockImplementationOnce(() => {
      started.resolve();
      return session.promise;
    });
    const pending = reader.listBooks();
    const checked = expect(pending).rejects.toMatchObject({code: 'auth'});
    await started.promise;
    publishAuth({id: 'different-owner'});
    session.resolve(sessionFor('different-owner', 'different-token'));

    await checked;
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('reader commands', () => {
  const ask = {
    operationId, resource: 'reader_turns', operation: 'ask', target: {source_id: book},
    expectedVersion: 0, patch: {
      section_id: section, layer: 'original', anchor: {exact: 'x', prefix: '', suffix: ''}, question: 'Why?',
    },
  } satisfies ReaderCommand;

  it('uses the audited RPC and preserves operation ID, target, version and conflict receipt', async () => {
    const conflict: ReaderReceipt = {
      operationId, status: 'conflict', actionNo: null, changed: [],
      conflict: {expectedVersion: 0, currentVersion: 1},
    };
    transport.mockImplementation(async () => Response.json(conflict));
    await expect(reader.command(ask)).resolves.toEqual(conflict);
    await expect(reader.command(ask)).resolves.toEqual(conflict);
    for (const [request] of transport.mock.calls) {
      expect(new URL(request.url).pathname).toBe('/rest/v1/rpc/reader_command');
      expect(request.method).toBe('POST');
      expect(await request.json()).toEqual({p: {...ask, schemaVersion: 1}});
    }
  });

  it('calls existing undo and uses the inverse action number for redo', async () => {
    transport.mockResolvedValueOnce(Response.json({undone: 10, as: 11, changes: 1}))
      .mockResolvedValueOnce(Response.json({undone: 11, as: 12, changes: 1}));
    const undo = await reader.undo(10);
    expect(await reader.redo(undo.as)).toEqual({undone: 11, as: 12, changes: 1});
    for (const [index, [request]] of transport.mock.calls.entries()) {
      expect(new URL(request.url).pathname).toBe('/rest/v1/rpc/undo_action');
      expect(await request.json()).toEqual({p_user: owner, p_no: 10 + index});
    }
  });

  it('uses the verified session for dispatch even if the shared SDK has obtained another token', async () => {
    vi.mocked(client.auth.getSession).mockResolvedValue(sessionFor('different-owner', 'different-token'))
      .mockResolvedValueOnce(sessionFor(owner, 'test-session'));
    transport.mockResolvedValueOnce(Response.json({status: 'ok', operationId, actionNo: 7, changed: []}));

    await expect(reader.command(ask)).resolves.toMatchObject({status: 'ok'});
    expect(client.auth.getSession).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0].headers.get('Authorization')).toBe('Bearer test-session');
  });

  it('reports database validation errors through the Lemma error contract', async () => {
    transport.mockResolvedValueOnce(Response.json({code: '23514', message: 'Reader quote is too long'}, {status: 400}));
    await expect(reader.command(ask)).rejects.toMatchObject({code: 'invalid', message: 'Reader quote is too long'});
  });
});

it('defaults Reader off and enables it in Beta testing', () => {
  expect(resolveFlags({allowOverrides: false}).reader).toBe(false);
  expect(resolveFlags({allowOverrides: false, betaTesting: true}).reader).toBe(true);
});
