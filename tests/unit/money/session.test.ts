import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), createClient: vi.fn(() => ({ rpc: vi.fn() })) }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('../../../src/data/env', () => ({ supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'public-test' }));
vi.mock('../../../src/data/live/client', () => ({ liveClient: () => ({ auth: { getSession: mocks.getSession } }) }));
import { publishAuth } from '../../../src/data/authBoundary';
import { getMoneyOwnerSession, moneySessionKey } from '../../../src/data/money/session';

const storageKey = 'sb-example-auth-token';
const originalSessionId = '27ba7e99-a2be-4ac5-9f32-3c79d9e9f251';
const ownerId = '27ba7e99-a2be-4ac5-9f32-3c79d9e9f252';

function setSession(sessionId: string, signature: string) {
  const access_token = `header.${btoa(JSON.stringify({ sub: ownerId, session_id: sessionId }))}.${signature}`;
  const session = { user: { id: ownerId }, access_token };
  localStorage.setItem(storageKey, JSON.stringify(session));
  mocks.getSession.mockResolvedValue({ data: { session }, error: null });
}

describe('Money request identity', () => {
  beforeEach(() => {
    localStorage.removeItem(storageKey);
    vi.clearAllMocks(); publishAuth({ id: 'owner-a' });
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'owner-a' }, access_token: 'owner-a-token' } }, error: null });
  });
  it('pins the original bearer and rejects a later account switch', async () => {
    const request = await getMoneyOwnerSession();
    expect(request.sessionId).toBeNull();
    const options = mocks.createClient.mock.calls[0]?.[2] as unknown as { accessToken(): Promise<string> };
    expect(await options.accessToken()).toBe('owner-a-token');
    publishAuth({ id: 'owner-b' });
    expect(await options.accessToken()).toBe('owner-a-token');
    expect(() => request.assertCurrent()).toThrow('account changed');
  });
  it('keys a request to the validated session claim of its captured bearer', async () => {
    const sessionId = '27ba7e99-a2be-4ac5-9f32-3c79d9e9f251';
    const token = (owner: string) => `header.${btoa(JSON.stringify({ sub: owner, session_id: sessionId }))}.signature`;
    const response = (access_token: string) => ({ data: { session: { user: { id: 'owner-a' }, access_token } }, error: null });
    mocks.getSession.mockResolvedValueOnce(response(token('owner-a'))).mockResolvedValueOnce(response(token('owner-b')));
    expect((await getMoneyOwnerSession()).sessionId).toBe(sessionId);
    expect((await getMoneyOwnerSession()).sessionId).toBeNull();
  });
  it('does not create a request client if identity changes while reading the session', async () => {
    mocks.getSession.mockImplementation(async () => {
      publishAuth({ id: 'owner-b' });
      return { data: { session: { user: { id: 'owner-a' }, access_token: 'owner-a-token' } }, error: null };
    });
    await expect(getMoneyOwnerSession()).rejects.toThrow('Sign in');
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it('rejects a cached session after explicit sign-out', async () => {
    const request = await getMoneyOwnerSession();
    publishAuth(null);
    expect(() => request.assertCurrent()).toThrow('account changed');
    vi.clearAllMocks();
    await expect(getMoneyOwnerSession()).rejects.toThrow('Sign in');
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it('keeps the original identity on refresh and invalidates it on a new same-owner sign-in', async () => {
    publishAuth({ id: ownerId });
    setSession(originalSessionId, 'initial');
    const request = await getMoneyOwnerSession();
    const binding = moneySessionKey();
    setSession(originalSessionId, 'refreshed');
    expect(moneySessionKey()).toBe(binding);
    expect(() => request.assertCurrent()).not.toThrow();
    setSession('27ba7e99-a2be-4ac5-9f32-3c79d9e9f253', 'replacement');
    expect(moneySessionKey()).not.toBe(binding);
    expect(() => request.assertCurrent()).toThrow('account changed');
    expect((await getMoneyOwnerSession()).sessionId).toBe('27ba7e99-a2be-4ac5-9f32-3c79d9e9f253');
  });
});
