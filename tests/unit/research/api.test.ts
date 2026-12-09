import {afterEach, beforeEach, expect, it, vi} from 'vitest';

const owner = '11111111-1111-4111-8111-111111111111';
const otherOwner = '22222222-2222-4222-8222-222222222222';
const runId = '33333333-3333-4333-8333-333333333333';
const sessionId = '44444444-4444-4444-8444-444444444444';
const createdAt = '2026-12-08T04:15:00+00:00';
const transport = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();
const realUrl = window.location.href;
let storageKey: string;
let testNumber = 0;

function saveSession(userId = owner) {
  const jwt = `e30.${btoa(JSON.stringify({sub: userId, session_id: sessionId}))}.research-test`;
  localStorage.setItem(storageKey, JSON.stringify({access_token: jwt, refresh_token: 'test-refresh', token_type: 'bearer',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: {id: userId}}));
  return jwt;
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('fetch', transport);
  window.history.replaceState({}, '', '/?flags=researchRuns');
  const host = `research-session-${++testNumber}`;
  storageKey = `sb-${host}-auth-token`;
  vi.doMock('../../../src/data/env', () => ({supabaseUrl: `https://${host}.test`, supabasePublishableKey: 'test-publishable-key'}));
  transport.mockReset();
  saveSession();
});

afterEach(async () => {
  const {liveClient} = await import('../../../src/data/live/client');
  await liveClient().auth.dispose();
  vi.doUnmock('../../../src/data/env');
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', realUrl);
});

it('reads owner-scoped run pages and completed sources through authenticated RLS', async () => {
  const expected = [{id: runId, created_at: createdAt}];
  transport.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.method).toBe('GET');
    if (url.pathname.endsWith('/life_research_sources')) {
      expect(url.searchParams.get('run_id')).toBe(`eq.${runId}`);
      expect(url.searchParams.get('status')).toBe('in.(read,skipped,quarantined)');
      expect(url.searchParams.get('select')).toBe('id,title,url,used_for,status');
      return Response.json([{id: 'source', title: 'Public source', url: 'https://example.org', used_for: 'Context', status: 'read'}]);
    }
    expect(url.pathname).toBe('/rest/v1/life_research_runs');
    expect(url.searchParams.get('owner_id')).toBe(`eq.${owner}`);
    expect(url.searchParams.get('select')).not.toContain('report_md');
    if (url.searchParams.has('id')) expect(url.searchParams.get('id')).toBe(`eq.${runId}`);
    else {
      expect(url.searchParams.get('order')).toBe('created_at.desc,id.desc');
      expect(url.searchParams.get('limit')).toBe('26');
      expect(url.searchParams.get('or')).toBe(`(created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${runId}))`);
    }
    return Response.json(expected);
  });
  const {readResearchRun, readResearchRuns} = await import('../../../src/features/research/api');
  const signal = new AbortController().signal;
  await expect(readResearchRuns({created_at: createdAt, id: runId}, signal)).resolves.toEqual({runs: expected, next: null});
  await expect(readResearchRun(runId, signal)).resolves.toMatchObject({run: expected[0], sources: [{used_for: 'Context'}]});
  expect(transport).toHaveBeenCalledTimes(3);
});

it('persists the edge flag with a compare-and-swap and preserves concurrently saved settings', async () => {
  const original = {reader: true};
  const concurrent = {reader: true, anotherFlag: false};
  const reads = [original, concurrent];
  const writes: unknown[] = [];
  transport.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/rest/v1/settings');
    expect(url.searchParams.get('user_id')).toBe(`eq.${owner}`);
    if (init?.method === 'GET') return Response.json({flags: reads.shift()});
    expect(init?.method).toBe('PATCH');
    expect(url.searchParams.get('flags')).toBe(`eq.${JSON.stringify(writes.length ? concurrent : original)}`);
    const body = JSON.parse(String(init.body));
    writes.push(body);
    return Response.json(writes.length === 1 ? [] : [body]);
  });
  const {enableConnectorResearch} = await import('../../../src/features/research/api');
  await expect(enableConnectorResearch()).resolves.toBeUndefined();
  expect(writes).toEqual([{flags: {...original, researchRuns: true}}, {flags: {...concurrent, researchRuns: true}}]);
  expect(transport).toHaveBeenCalledTimes(4);
});

it('sends no caller metadata and accepts only acknowledged owner controls', async () => {
  const token = saveSession();
  const statuses = [200, 409, 404, 200, 200];
  const controls = ['pause', 'stop', 'resume', 'delete', 'delete'];
  transport.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.pathname + url.search).toBe('/functions/v1/mcp/life?research=control');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${token}`);
    expect(JSON.parse(String(init?.body))).toEqual({run_id: runId, op: controls.shift()});
    if (statuses[0] !== 200) return Response.json({ok: false}, {status: statuses.shift()});
    statuses.shift();
    return Response.json({ok: true, deleted: statuses.length === 0});
  });
  const {controlResearchRun} = await import('../../../src/features/research/api');
  await expect(controlResearchRun(runId, 'pause')).resolves.toBeUndefined();
  await expect(controlResearchRun(runId, 'stop')).rejects.toMatchObject({code: 'conflict'});
  await expect(controlResearchRun(runId, 'resume')).rejects.toMatchObject({code: 'not_found'});
  await expect(controlResearchRun(runId, 'delete')).rejects.toMatchObject({code: 'server'});
  await expect(controlResearchRun(runId, 'delete')).resolves.toBeUndefined();
  expect(transport).toHaveBeenCalledTimes(5);
});

it('discards a control response if another tab changes accounts mid-request', async () => {
  const {controlResearchRun} = await import('../../../src/features/research/api');
  await (await import('../../../src/features/reader/library/live')).libraryOwner();
  transport.mockImplementation(async () => {
    saveSession(otherOwner);
    return Response.json({ok: true});
  });
  await expect(controlResearchRun(runId, 'stop')).rejects.toMatchObject({code: 'auth'});
  expect(transport).toHaveBeenCalledOnce();
});

it('keeps Research traffic off with the feature flag disabled', async () => {
  window.history.replaceState({}, '', '/?flags=-researchRuns');
  const {controlResearchRun, enableConnectorResearch, readResearchRuns} = await import('../../../src/features/research/api');
  await expect(readResearchRuns(null, new AbortController().signal)).rejects.toMatchObject({code: 'auth'});
  await expect(controlResearchRun(runId, 'pause')).rejects.toMatchObject({code: 'auth'});
  await expect(enableConnectorResearch()).rejects.toMatchObject({code: 'auth'});
  expect(transport).not.toHaveBeenCalled();
});
