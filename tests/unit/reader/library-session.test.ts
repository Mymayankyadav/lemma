import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const owner = '11111111-1111-4111-8111-111111111111';
const otherOwner = '22222222-2222-4222-8222-222222222222';
const sessionId = '33333333-3333-4333-8333-333333333333';
const sourceId = '44444444-4444-4444-8444-444444444444';
const source = { id: sourceId, title: 'Signed-in owner’s book', status: 'ready', projects: { id: 'path', slug: 'logic', title: 'Logic' } };
const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json(source));
let storageKey: string;
let testNumber = 0;

function saveSession(id: string, savedSessionId = sessionId, signature = 'synthetic-test') {
  const claims = btoa(JSON.stringify({ sub: id, session_id: savedSessionId }));
  localStorage.setItem(storageKey, JSON.stringify({
    access_token: `e30.${claims}.${signature}`, refresh_token: 'synthetic-refresh', token_type: 'bearer',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id },
  }));
}

beforeEach(() => {
  vi.resetModules();
  const host = `library-session-${++testNumber}`;
  storageKey = `sb-${host}-auth-token`;
  vi.doMock('../../../src/data/env', () => ({ supabaseUrl: `https://${host}.test`, supabasePublishableKey: 'library-fixture-key' }));
  transport.mockReset().mockImplementation(async () => Response.json(source));
  vi.stubGlobal('fetch', transport);
  saveSession(owner);
});

afterEach(async () => {
  const { liveClient } = await import('../../../src/data/live/client');
  await liveClient().auth.dispose();
  localStorage.clear();
  vi.doUnmock('../../../src/data/env');
  vi.unstubAllGlobals();
});

it.each([['switches accounts', otherOwner], ['signs out', null]])(
  'discards a Library source response when another tab %s before the auth event', async (_change, nextOwner) => {
    const { libraryOwner, liveSource } = await import('../../../src/features/reader/library/live');
    const { authOwner } = await import('../../../src/data/authBoundary');
    await libraryOwner();
    transport.mockImplementationOnce(async () => {
      if (nextOwner) saveSession(nextOwner);
      else localStorage.removeItem(storageKey);
      expect(authOwner()).toBe(owner);
      return Response.json(source);
    });

    await expect(liveSource(sourceId)).rejects.toMatchObject({ code: 'auth' });
    expect(transport).toHaveBeenCalledOnce();
  },
);

it('stops a pending source write when the saved session changes before the auth event', async () => {
  const { libraryOwner } = await import('../../../src/features/reader/library/live');
  const scope = await libraryOwner();
  saveSession(owner, '55555555-5555-4555-8555-555555555555');

  const result = await scope.db.from('sources').insert({ id: sourceId, user_id: scope.userId });
  expect(transport).not.toHaveBeenCalled();
  expect(result.error).toMatchObject({ message: expect.stringContaining('The signed-in account changed.') });
});

it('accepts a Library response when another tab refreshes the same session', async () => {
  const { libraryOwner, liveSource } = await import('../../../src/features/reader/library/live');
  await libraryOwner();
  transport.mockImplementationOnce(async () => {
    saveSession(owner, sessionId, 'synthetic-refreshed');
    return Response.json(source);
  });
  await expect(liveSource(sourceId)).resolves.toMatchObject({ id: sourceId, title: source.title });
});

it.each(['rendered PDF', 'native TeX'])('reopens a legacy TeX source with its actual %s upload format', async kind => {
  const { libraryOwner, originalFile } = await import('../../../src/features/reader/library/live');
  const { sourcePdf } = await import('../../../supabase/functions/reader-import/original');
  await libraryOwner();
  const text = String.raw`\section{Probability} Probability of independent events.`;
  const stored = kind === 'native TeX' ? sourcePdf(new Blob([text]), 'tex') : new Blob(['%PDF-1.4 fixture'], { type: 'application/pdf' });
  transport.mockImplementation(async input => new URL(String(input)).pathname.startsWith('/storage/')
    ? new Response(await stored.arrayBuffer(), { headers: { 'Content-Type': 'application/pdf' } })
    : Response.json({ storage_path: `${owner}/${sourceId}.pdf`, bytes: stored.size }));
  const file = await originalFile({ id: sourceId, projectId: 'path', path: { id: 'path', slug: 'logic', title: 'Logic' },
    filename: 'notes.tex', title: 'Notes', short: 'notes', status: 'ready', pageCount: 1, hasText: true, outline: [],
    createdAt: '2026-12-05T00:00:00Z' });
  expect(file?.name).toBe(kind === 'native TeX' ? 'notes.tex' : 'notes.tex.pdf');
  expect(file?.type).toBe(kind === 'native TeX' ? 'text/x-tex' : 'application/pdf');
});

it.each([true, false])('identifies a legacy raw TeX index from its owner-scoped attachment history: %s', async legacy => {
  transport.mockImplementation(async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1);
    if (table === 'source_pages') return Response.json([{ page: 1, label: '1', body: '\\section{Sets} Corrected text.', transcribed_at: '2026-12-05T00:00:00Z' }]);
    expect(table).toBe('action_changes');
    expect(url.searchParams.get('actions.user_id')).toBe(`eq.${owner}`);
    expect(url.searchParams.get('table_name')).toBe('eq.sources');
    expect(url.searchParams.get('row_pk')).toBe(`eq.${JSON.stringify({ id: sourceId })}`);
    expect(url.searchParams.get('op')).toBe('eq.update');
    expect(url.searchParams.get('old')).toBe('cs.' + JSON.stringify({ status: 'ready', storage_path: null }));
    expect(url.searchParams.get('new')).toBe('cs.' + JSON.stringify({ status: 'ready', storage_path: `${owner}/${sourceId}.pdf` }));
    return Response.json(legacy ? [{ action_no: 1 }] : []);
  });
  const { existingPages } = await import('../../../src/features/reader/library/live');
  const pages = await existingPages({ id: sourceId, projectId: 'path', path: { id: 'path', slug: 'logic', title: 'Logic' },
    filename: 'notes.tex', storedName: `${sourceId}.pdf`, title: 'Notes', short: 'notes', status: 'ready', pageCount: 1,
    hasText: true, outline: [], createdAt: '2026-12-05T00:00:00Z' }, true);
  expect(pages.legacyTexIndex).toBe(legacy);
  expect(pages.transcribedPages).toEqual([1]);
  expect(pages.pages[0].body).toBe('\\section{Sets} Corrected text.');
});

it.each(['position', 'progress', 'retired progress'])('keeps the original last-read date and Continue order after a deleted book’s %s is restored', async reading => {
  const oldRead = '2026-12-02T00:00:00Z', newerRead = '2026-12-03T00:00:00Z', restored = '2026-12-05T00:00:00Z';
  const newerId = '55555555-5555-4555-8555-555555555555';
  const sources = [
    { ...source, filename: 'older.pdf', project_id: 'path', page_count: 1, has_text: true, outline: [] },
    { ...source, id: newerId, title: 'Actually read more recently', filename: 'newer.pdf', project_id: 'path', page_count: 1, has_text: true, outline: [] },
  ];
  const positions = [{ id: 'newer-position', source_id: newerId, layer: 'original' },
    ...(reading === 'position' ? [{ id: 'older-position', source_id: sourceId, layer: 'original' }] : [])];
  const progress = reading !== 'position' ? ['first', 'second'].map(id => ({
    id: `${id}-progress`, source_id: sourceId, section_id: reading === 'retired progress' ? `${id}-retired` : id, layer: 'original', status: 'done',
  })) : [];
  const sections = ['first', 'second'].map((id, ord) => ({ id, source_id: sourceId, parent_id: null, ord, kind: 'section', title: id, active: true }));
  const records = [...positions.map(row => ({ ...row, table: 'reader_positions' })), ...progress.map(row => ({ ...row, table: 'reader_progress' }))];
  const events = records.flatMap(row => [
    { row_pk: { user_id: owner, id: row.id }, table_name: row.table, action_no: row.source_id === newerId ? 2 : 1,
      actions: { created_at: row.source_id === newerId ? newerRead : oldRead, undoes: null } },
    ...(row.source_id === sourceId ? [{ row_pk: { user_id: owner, id: row.id }, table_name: row.table, action_no: 4,
      actions: { created_at: restored, undoes: 3 } }] : []),
  ]);
  const tables: Record<string, unknown[]> = { sources, reader_sections: sections, reader_layers: [], reader_positions: positions, reader_progress: progress };
  transport.mockImplementation(async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!;
    if (table !== 'action_changes') return Response.json(tables[table] ?? []);
    const one = url.searchParams.get('row_pk');
    const ids = one ? [JSON.parse(one.slice(3)).id]
      : (url.searchParams.get('row_pk->>id') ?? '').slice(4, -1).split(',');
    const history = events.filter(event => `eq.${event.table_name}` === url.searchParams.get('table_name') && ids.includes(event.row_pk.id) &&
      (url.searchParams.get('actions.undoes') !== 'is.null' || event.actions.undoes === null));
    return Response.json(history.sort((a, b) => b.action_no - a.action_no).slice(0, 1));
  });
  const { liveLibrary } = await import('../../../src/features/reader/library/live');
  const { libraryBooks } = await import('../../../src/features/reader/library/model');
  const { books, recent } = libraryBooks(await liveLibrary());
  expect(books.find(book => book.source.id === sourceId)?.lastRead).toBe(oldRead);
  expect(recent.map(book => book.source.id)).toEqual([newerId, sourceId]);
});

it.each(['skipped', 'unread'])('keeps the actual read date after marking progress %s, without treating that change as a read', async status => {
  const readAt = '2026-12-05T00:00:00Z', changedAt = '2026-12-06T00:00:00Z';
  const neverId = '55555555-5555-4555-8555-555555555555';
  const sources = [sourceId, neverId].map(id => ({ ...source, id, project_id: 'path', filename: 'book.pdf',
    page_count: 1, has_text: true, outline: [] }));
  const progress = [sourceId, neverId].map(id => ({ id: `${id}-progress`, source_id: id, section_id: `${id}-section`,
    layer: 'original', status }));
  const sections = progress.map(row => ({ id: row.section_id, source_id: row.source_id, parent_id: null,
    ord: 0, kind: 'section', title: 'Introduction', active: true }));
  const events = [
    { row_pk: { user_id: owner, id: progress[0].id }, table_name: 'reader_progress', action_no: 1,
      new: { ...progress[0], status: 'done' }, actions: { created_at: readAt, undoes: null } },
    ...progress.map((row, index) => ({ row_pk: { user_id: owner, id: row.id }, table_name: 'reader_progress', action_no: index + 2,
      new: row, actions: { created_at: changedAt, undoes: null } })),
  ];
  const tables: Record<string, unknown[]> = { sources, reader_sections: sections, reader_layers: [], reader_positions: [], reader_progress: progress };
  transport.mockImplementation(async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!;
    if (table !== 'action_changes') return Response.json(tables[table] ?? []);
    expect(url.searchParams.get('new->>status')).toBe('in.(reading,skimmed,done)');
    expect(url.searchParams.get('actions.undoes')).toBe('is.null');
    const id = JSON.parse(url.searchParams.get('row_pk')!.slice(3)).id;
    return Response.json(events.filter(event => event.row_pk.id === id && ['reading', 'skimmed', 'done'].includes(event.new.status))
      .sort((a, b) => b.action_no - a.action_no).slice(0, 1));
  });
  const { liveLibrary } = await import('../../../src/features/reader/library/live');
  const { libraryBooks } = await import('../../../src/features/reader/library/model');
  const { books, recent } = libraryBooks(await liveLibrary());
  expect(books.find(book => book.source.id === sourceId)).toMatchObject({ lastRead: readAt, progress: 0 });
  expect(books.find(book => book.source.id === neverId)?.lastRead).toBeNull();
  expect(recent.map(book => book.source.id)).toEqual([sourceId]);
});

it('keeps a retired preparation marker available without showing its retired chapter', async () => {
  const operation = '10000000-0000-4000-8000-000000000001';
  const anchor = 'lemma:prepared:73:' + operation + ':' + 'a'.repeat(64) + ':mistaken';
  const rows = [
    { id: 'retained', source_id: sourceId, parent_id: null, ord: 0, kind: 'section', title: 'Foundations', anchor: 'foundations', active: true },
    { id: 'retired', source_id: sourceId, parent_id: null, ord: 1, kind: 'section', title: 'Mistaken Heading', anchor, active: false },
  ];
  transport.mockImplementation(async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1);
    if (table === 'sources') return Response.json([{ ...source, filename: 'notes.md', page_count: 1, has_text: true, outline: [] }]);
    if (table === 'reader_sections') {
      expect(url.searchParams.get('or')).toBe('(active.eq.true,anchor.like.lemma:prepared:%)');
      return Response.json(rows);
    }
    return Response.json([]);
  });
  const { liveLibrary } = await import('../../../src/features/reader/library/live');
  const { libraryBooks } = await import('../../../src/features/reader/library/model');
  const data = await liveLibrary();
  expect(data.sections.map(section => section.id)).toEqual(['retained']);
  expect(data.preparationAnchors).toEqual([{ sourceId, anchor }]);
  expect(libraryBooks(data).books[0].preparationOperationId).toBe(operation);
});
