// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeDelivery, PracticeScoreRequest } from '../../../supabase/functions/_shared/practice/delivery';
import { edgeUserToken } from '../fixtures/edge-user-token';

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}));
vi.mock('npm:@supabase/supabase-js@2.118.0', () => ({ createClient }));
// The browser routes do not initialize the MCP protocol or its Deno-only dependencies.
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({ createClient, createMcpHandler: vi.fn() }));
vi.mock('../../../supabase/functions/mcp/server.ts', () => ({ buildServer: vi.fn() }));
vi.mock('../../../supabase/functions/mcp/money-profile.ts', () => ({
  serveMoney: vi.fn(), serveMoneyAppEvaluation: vi.fn(), validatedMoneyCaller: vi.fn(),
}));
vi.mock('../../../supabase/functions/mcp/tutor-profile.ts', () => ({ serveTutor: vi.fn() }));

const owner = '123e4567-e89b-42d3-a456-426614174000';
const browser = edgeUserToken(owner, { user_metadata: { client_id: 'profile-field' } });
const score: PracticeScoreRequest = {
  operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  learnerConfirmed: true,
  outcome: { result: 'ok', hintLevel: 0, novelty: 'novel' },
};
const delivery: PracticeDelivery = {
  status: 'available', question: 'Find a unit vector.', arm: 'native',
  itemId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', itemVersion: 1,
  requestId: score.requestId, projectId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
};
const receipt = {
  status: 'ok', operationId: score.operationId, requestId: score.requestId, attemptId: '42', actionNo: 7,
};
const getUser = vi.fn();
const rpc = vi.fn();
const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
let handle: (request: Request) => Promise<Response>;

const routes = ['agenda', 'practice-question', 'practice-result'] as const;
function request(route: typeof routes[number], token: string): Request {
  const headers = new Headers({ Authorization: `Bearer ${token}`, Origin: 'https://app.example.test' });
  if (route === 'practice-question') headers.set('Idempotency-Key', score.requestId);
  if (route === 'practice-result') {
    headers.set('Idempotency-Key', score.operationId);
    headers.set('Content-Type', 'application/json');
  }
  return new Request(`https://project.example.test/functions/v1/mcp/${route}`, {
    method: 'POST', headers, body: route === 'practice-result' ? JSON.stringify(score) : undefined,
  });
}

beforeAll(async () => {
  const env: Record<string, string> = {
    SUPABASE_URL: 'https://project.example.test', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
  };
  vi.stubGlobal('Deno', { serve, env: { get: (name: string) => env[name] } });
  await import('../../../supabase/functions/mcp/index.ts');
  expect(serve).toHaveBeenCalledOnce();
  handle = serve.mock.calls[0][0];
});

afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  getUser.mockReset().mockResolvedValue({ data: { user: { id: owner } }, error: null });
  rpc.mockReset();
  createClient.mockReturnValue({ auth: { getUser }, rpc });
});

describe('OS-L15c browser routes at the MCP Edge entry point', () => {
  it.each(routes)('%s refuses verified OAuth tokens and unauthenticated tokens before any RPC', async route => {
    for (const client_id of ['fixture-client', null]) {
      const token = edgeUserToken(owner, { client_id });
      const response = await handle(request(route, token));
      expect(response.status).toBe(403);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(getUser).toHaveBeenLastCalledWith(token);
    }

    const unverified = edgeUserToken(owner, { client_id: 'unverified-client' });
    getUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('Invalid token') });
    expect((await handle(request(route, unverified))).status).toBe(401);
    expect(getUser).toHaveBeenLastCalledWith(unverified);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns the agenda for a verified browser session', async () => {
    rpc.mockResolvedValueOnce({ data: false, error: null });
    const response = await handle(request('agenda', browser));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ released: false, agenda: null });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('lemma_plan_released');
    expect(getUser).toHaveBeenCalledExactlyOnceWith(browser);
  });

  it('returns a previously delivered question for the verified browser owner', async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({
        data: { asOf: '2026-12-05T00:00:00Z', watermark: 'fixture', rows: { settings: { scheduling_algorithm: 'legacy' } } },
        error: null,
      })
      .mockResolvedValueOnce({ data: delivery, error: null });
    const response = await handle(request('practice-question', browser));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(delivery);
    expect(rpc).toHaveBeenNthCalledWith(2, 'lemma_agenda_snapshot', { p_owner: owner });
    expect(rpc).toHaveBeenNthCalledWith(3, 'lemma_deliver_practice', {
      p_owner: owner, p_request: score.requestId, p_selection: null,
    });
    expect(getUser).toHaveBeenCalledExactlyOnceWith(browser);
  });

  it('records the browser owner’s explicit practice result', async () => {
    rpc.mockResolvedValueOnce({ data: receipt, error: null });
    const response = await handle(request('practice-result', browser));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(receipt);
    expect(rpc).toHaveBeenCalledExactlyOnceWith('lemma_record_practice', {
      p_owner: owner, p_operation: score.operationId, p_request: score.requestId,
      p_outcome: score.outcome, p_source: 'app',
    });
    expect(getUser).toHaveBeenCalledExactlyOnceWith(browser);
  });
});
