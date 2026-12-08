import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {activeBrowserUntil} from '../../../src/features/browser-hub/sessions';
import {platformPort} from '../../../src/platform/port';
import {recentSession} from '../../../src/ui/v7/recentScope';

const db = vi.hoisted(() => ({from: vi.fn(), read: vi.fn(), filters: [] as unknown[][]}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => db}));
const until = Date.now() + 60_000;

beforeEach(() => {
  history.replaceState(null, '', '/?demo=0&flags=life');
  publishAuth({id: 'owner-a'});
  db.filters = [];
  db.read.mockResolvedValue({data: [{expires_at: new Date(until).toISOString()}], error: null});
  db.from.mockImplementation(() => {
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => {db.filters.push(['eq', ...args]); return query;},
      in: (...args: unknown[]) => {db.filters.push(['in', ...args]); return query;},
      is: (...args: unknown[]) => {db.filters.push(['is', ...args]); return query;},
      gt: (...args: unknown[]) => {db.filters.push(['gt', ...args]); return query;},
      order: () => query,
      limit: () => query,
      abortSignal: () => query,
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => db.read().then(resolve, reject),
    };
    return query;
  });
  vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  vi.spyOn(platformPort.life, 'browserSessions').mockResolvedValue({ok: false, error: 'unsupported'});
});

afterEach(() => {
  publishAuth(null);
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('active Browser sessions', () => {
  it.each([true, false])('uses existing owner-scoped sessions when native discovery is unsupported (advertised: %s)', async advertised => {
    vi.mocked(platformPort.life.supports).mockReturnValue(advertised);
    expect(await activeBrowserUntil(recentSession())).toBe(until);
    expect(db.from).toHaveBeenCalledWith('life_browser_sessions');
    expect(db.filters).toEqual(expect.arrayContaining([
      ['eq', 'user_id', 'owner-a'], ['eq', 'state', 'active'], ['is', 'ended_at', null],
      ['in', 'mode', ['watch', 'drive']], ['gt', 'expires_at', expect.any(String)],
    ]));
  });

  it('uses supported native results without consulting synced data', async () => {
    vi.mocked(platformPort.life.browserSessions).mockResolvedValue({ok: true, sessions: [
      {id: 'active', kind: 'watch', state: 'active', task: 'Read', endsAt: new Date(until).toISOString()},
    ]});
    expect(await activeBrowserUntil(recentSession())).toBe(until);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('does not fall back after a native refusal other than unsupported', async () => {
    vi.mocked(platformPort.life.browserSessions).mockResolvedValue({ok: false, error: 'policy_denied'});
    expect(await activeBrowserUntil(recentSession())).toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('rechecks a synced session and rejects an expired result', async () => {
    const scope = recentSession();
    expect(await activeBrowserUntil(scope)).toBe(until);
    db.read.mockResolvedValue({data: [{expires_at: '2000-01-01T00:00:00.000Z'}], error: null});
    expect(await activeBrowserUntil(scope)).toBe(0);
    expect(db.read).toHaveBeenCalledTimes(2);
  });

  it('discards a synced result when the account changes during the read', async () => {
    db.read.mockImplementation(async () => {
      publishAuth({id: 'owner-b'});
      return {data: [{expires_at: new Date(until).toISOString()}], error: null};
    });
    expect(await activeBrowserUntil(recentSession())).toBe(0);
  });

  it.each(['/?demo=1&flags=life', '/?demo=0&flags=-life'])('never queries synced sessions for %s', async address => {
    history.replaceState(null, '', address);
    expect(await activeBrowserUntil(recentSession())).toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });
});
