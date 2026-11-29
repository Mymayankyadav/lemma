import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), createClient: vi.fn(() => ({ rpc: vi.fn() })) }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.createClient }));
vi.mock('../../../src/data/env', () => ({ supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'public-test' }));
vi.mock('../../../src/data/live/client', () => ({ liveClient: () => ({ auth: { getSession: mocks.getSession } }) }));
import { publishAuth } from '../../../src/data/authBoundary';
import { getMoneyOwnerSession } from '../../../src/data/money/session';

describe('Money request identity', () => {
  beforeEach(() => {
    vi.clearAllMocks(); publishAuth({ id: 'owner-a' });
    mocks.getSession.mockResolvedValue({ data: { session: { user: { id: 'owner-a' }, access_token: 'owner-a-token' } }, error: null });
  });
  it('pins the original bearer and rejects a later account switch', async () => {
    const request = await getMoneyOwnerSession();
    const options = mocks.createClient.mock.calls[0]?.[2] as unknown as { accessToken(): Promise<string> };
    expect(await options.accessToken()).toBe('owner-a-token');
    publishAuth({ id: 'owner-b' });
    expect(await options.accessToken()).toBe('owner-a-token');
    expect(() => request.assertCurrent()).toThrow('account changed');
  });
  it('does not create a request client if identity changes while reading the session', async () => {
    mocks.getSession.mockImplementation(async () => {
      publishAuth({ id: 'owner-b' });
      return { data: { session: { user: { id: 'owner-a' }, access_token: 'owner-a-token' } }, error: null };
    });
    await expect(getMoneyOwnerSession()).rejects.toThrow('Sign in');
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});
