import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {LiveAdapter} from '../../../src/data/live/adapter';

const fixture = vi.hoisted(() => {
  const query = {update: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(), single: vi.fn()};
  return {life: true, rpc: vi.fn(), from: vi.fn(() => query), query,
    getUser: vi.fn(async () => ({data: {user: {id: 'owner'}}, error: null}))};
});
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({
  rpc: fixture.rpc, from: fixture.from, auth: {getUser: fixture.getUser},
})}));
vi.mock('../../../src/flags', () => ({currentEffectiveShell: () => 'v7', isFlagOn: (name: string) => name === 'life' && fixture.life}));
vi.mock('../../../src/pdf/ingest', () => ({ingest: vi.fn()}));

beforeEach(() => {
  vi.clearAllMocks(); fixture.life = true;
  publishAuth({id: 'owner'});
  window.history.replaceState(null, '', '/#/');
  const options = Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({...options, timeZone: 'Asia/Kolkata'});
  fixture.rpc.mockImplementation(async (name: string) => ({
    data: {time_zone: name === 'life_workspace_setup' ? 'Asia/Kolkata' : 'UTC', new_per_day: 20}, error: null,
  }));
  fixture.query.single.mockResolvedValue({data: {time_zone: 'Asia/Kolkata', new_per_day: 20}, error: null});
});
afterEach(() => vi.restoreAllMocks());

it('initializes a Life Today owner in the browser zone with one RPC and no separate settings write', async () => {
  await expect(new LiveAdapter().bootstrap()).resolves.toMatchObject({timeZone: 'Asia/Kolkata', newPerDay: 20});
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('life_workspace_setup', {p_zone: 'Asia/Kolkata'});
  expect(fixture.from).not.toHaveBeenCalled();
});

it.each(['flag off', 'another route'])('keeps the existing setup path for %s', async scenario => {
  if (scenario === 'flag off') fixture.life = false;
  else window.history.replaceState(null, '', '/#/life');
  await expect(new LiveAdapter().bootstrap()).resolves.toMatchObject({timeZone: 'Asia/Kolkata'});
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith('bootstrap');
  expect(fixture.query.update).toHaveBeenCalledExactlyOnceWith({time_zone: 'Asia/Kolkata'});
});

it('uses legacy setup when the additive Today endpoint has not reached the database yet', async () => {
  fixture.rpc.mockResolvedValueOnce({data: null, error: {code: 'PGRST202'}});
  await expect(new LiveAdapter().bootstrap()).resolves.toMatchObject({timeZone: 'Asia/Kolkata'});
  expect(fixture.rpc.mock.calls.map(call => call[0])).toEqual(['life_workspace_setup', 'bootstrap']);
  expect(fixture.query.update).toHaveBeenCalledWith({time_zone: 'Asia/Kolkata'});
});

it('does not fall back around a rejected first-party setup request', async () => {
  fixture.rpc.mockResolvedValueOnce({data: null, error: {code: '42501', message: 'First-party Life owner required'}});
  await expect(new LiveAdapter().bootstrap()).rejects.toMatchObject({code: 'auth'});
  expect(fixture.rpc).toHaveBeenCalledTimes(1);
  expect(fixture.from).not.toHaveBeenCalled();
});
