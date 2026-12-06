import {afterEach, beforeEach, expect, it, vi} from 'vitest';

const owner = '3a8438ac-6513-4b9a-b342-3948c00a70e9';
const otherOwner = '709e209a-c688-4b89-87f4-2f9e8a3acb40';
const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json([]));

function mockProject(host: string) {
  vi.doMock('../../../src/data/env', () => ({
    supabaseUrl: 'https://' + host + '.test',
    supabasePublishableKey: 'reader-test-public-key',
  }));
  return 'sb-' + host + '-auth-token';
}

function saveSession(storageKey: string, id: string, signature = 'synthetic-test') {
  const sessionId = '08f9c95d-a0e8-4851-9962-f456dcef05b1';
  const payload = btoa(JSON.stringify({sub: id, session_id: sessionId}));
  const token = 'e30.' + payload + '.' + signature;
  localStorage.setItem(storageKey, JSON.stringify({
    access_token: token,
    refresh_token: 'synthetic-refresh',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
    user: {id},
  }));
  return token;
}

beforeEach(() => {
  vi.resetModules();
  transport.mockClear();
  vi.stubGlobal('fetch', transport);
});

afterEach(async () => {
  const {liveClient} = await import('../../../src/data/live/client');
  await liveClient().auth.dispose();
  localStorage.clear();
  vi.doUnmock('../../../src/data/env');
  vi.unstubAllGlobals();
});

it('reads books with a saved session before the SDK first publishes the account', async () => {
  const storageKey = mockProject('reader-restored');
  const token = saveSession(storageKey, owner);
  const {reader} = await import('../../../src/data/reader');

  await expect(reader.listBooks()).resolves.toEqual({rows: [], nextOffset: null});
  expect(transport).toHaveBeenCalledOnce();
  const [input, init] = transport.mock.calls[0];
  expect(new Request(input, init).headers.get('Authorization')).toBe('Bearer ' + token);
});

it('rejects the first request if the saved account switches before SDK initialization', async () => {
  const storageKey = mockProject('reader-switched');
  saveSession(storageKey, owner);
  const {reader} = await import('../../../src/data/reader');

  const pending = reader.listBooks();
  saveSession(storageKey, otherOwner);

  await expect(pending).rejects.toMatchObject({code: 'auth'});
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  ['switches accounts', otherOwner, 'reader-tab-switch'],
  ['signs out', null, 'reader-tab-sign-out'],
])('discards an in-flight response after another tab %s before the SDK notification', async (_event, newOwner, host) => {
  const storageKey = mockProject(host);
  saveSession(storageKey, owner);
  const {reader} = await import('../../../src/data/reader');
  const {authOwner} = await import('../../../src/data/authBoundary');
  await reader.listBooks();

  transport.mockImplementationOnce(async () => {
    if (newOwner) saveSession(storageKey, newOwner);
    else localStorage.removeItem(storageKey);
    expect(authOwner()).toBe(owner);
    return Response.json([{source_id: 'previous-owner-book'}]);
  });

  await expect(reader.listBooks()).rejects.toMatchObject({code: 'auth'});
});

it('accepts an in-flight response after refreshing the token for the same saved session', async () => {
  const storageKey = mockProject('reader-refresh');
  saveSession(storageKey, owner);
  const {reader} = await import('../../../src/data/reader');
  await reader.listBooks();

  transport.mockImplementationOnce(async () => {
    saveSession(storageKey, owner, 'synthetic-refreshed');
    return Response.json([{source_id: 'current-owner-book'}]);
  });

  await expect(reader.listBooks()).resolves.toEqual({rows: [{source_id: 'current-owner-book'}], nextOffset: null});
});
