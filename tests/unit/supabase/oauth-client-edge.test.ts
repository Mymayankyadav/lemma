// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { edgeUserToken } from '../fixtures/edge-user-token';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('npm:@supabase/supabase-js@2.118.0', () => ({ createClient }));
vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}));

const owner = '123e4567-e89b-42d3-a456-426614174000';
const browser = edgeUserToken(owner, { user_metadata: { client_id: 'profile-field' } });
const getUser = vi.fn();
const rpc = vi.fn();
const listBuckets = vi.fn();
const deleteUser = vi.fn();
const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
let handlers: Array<(request: Request) => Promise<Response>>;
const accountRequest = (token: string) => new Request('https://project.example.test/account-delete', {
  method: 'POST', headers: { authorization: `Bearer ${token}` },
  body: JSON.stringify({ confirmation: 'DELETE MY ACCOUNT', exportAcknowledged: true }),
});
const moneyRequest = (token: string) => new Request('https://project.example.test/money-sync/csv', {
  method: 'POST', headers: { authorization: `Bearer ${token}` },
  body: JSON.stringify({ text: 'Date,Description,Amount\n2026-12-01,Fixture,-10.00' }),
});

beforeAll(async () => {
  const env: Record<string, string> = { SUPABASE_URL: 'https://project.example.test', SUPABASE_SERVICE_ROLE_KEY: 'fixture' };
  vi.stubGlobal('Deno', { serve, env: { get: (name: string) => env[name] } });
  await import('../../../supabase/functions/account-delete/index.ts');
  await import('../../../supabase/functions/money-sync/index.ts');
  expect(serve).toHaveBeenCalledTimes(2);
  handlers = serve.mock.calls.map(([handler]) => handler);
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: owner } }, error: null });
  listBuckets.mockReset().mockResolvedValue({ data: [], error: null });
  deleteUser.mockReset().mockResolvedValue({ error: null });
  rpc.mockReset().mockResolvedValue({ data: { status: 'purged' }, error: null });
  createClient.mockReturnValue({ auth: { getUser, admin: { deleteUser } }, storage: { listBuckets }, rpc });
});

describe('OS-L15b OAuth-client boundary at the Edge entry points', () => {
  it.each([
    ['account-delete', 0, accountRequest],
    ['money-sync', 1, moneyRequest],
  ] as const)('%s rejects OAuth clients before running the action', async (_, index, request) => {
    const handler = handlers[index];
    for (const client_id of ['fixture-client', null]) {
      const token = edgeUserToken(owner, { client_id });
      expect((await handler(request(token))).status).toBe(403);
      expect(getUser).toHaveBeenCalledWith(token);
    }
    getUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('invalid token') });
    expect((await handler(request(browser))).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
    expect(listBuckets).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('lets the verified browser owner delete their account through the existing cleanup', async () => {
    const result = await handlers[0](accountRequest(browser));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ deleted: true });
    expect(getUser).toHaveBeenCalledWith(browser);
    expect(rpc).toHaveBeenNthCalledWith(1, 'lemma_begin_account_delete', { p_owner: owner });
    expect(rpc).toHaveBeenNthCalledWith(2, 'lemma_purge_account_rows', { p_owner: owner });
    expect(listBuckets).toHaveBeenCalledOnce();
    expect(deleteUser).toHaveBeenCalledWith(owner, false);
  });

  it('lets the verified browser session reach Money CSV parsing', async () => {
    const result = await handlers[1](moneyRequest(browser));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ grade: 'reported', fileHash: expect.any(String) });
    expect(getUser).toHaveBeenCalledWith(browser);
  });
});
