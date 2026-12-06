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
