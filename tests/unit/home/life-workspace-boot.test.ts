import {QueryClient} from '@tanstack/react-query';
import {beforeEach, expect, it, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import type {DeviceCommandApi} from '../../../src/data/device-commands/contract';
import type {HomeSummary, Settings} from '../../../src/data/types';
import {createLifeWorkspaceBoot} from '../../../src/features/home/v7/lifeWorkspaceBoot';
import {drainDeviceCommands, type RunDeps} from '../../../src/platform/deviceCommands';

const readChanges = vi.hoisted(() => vi.fn(async (cursor: number) => ({changes: [], nextCursor: cursor, reset: false})));
vi.mock('../../../src/data/sync/feed', () => ({readOwnerChanges: readChanges}));
const owner = '11111111-1111-4111-8111-111111111111';
const info = {key: 'one-browser-key', label: 'Web browser', platform: 'web' as const};
const device = {id: '22222222-2222-4222-8222-222222222222'};
const snapshot = (checkpoint = 120) => ({
  home: {projects: [], resume: null, due: 0, pendingProposals: 0, life: {rows: []}, todayWorkspace: null} as HomeSummary,
  settings: {timeZone: 'UTC', newPerDay: 20} as Settings, device, commands: [], checkpoint,
});
function api(): DeviceCommandApi {
  return {mode: 'live', register: vi.fn(async () => device), pending: vi.fn(async () => []),
    report: vi.fn(async () => ({accepted: true, status: 'applied'})), subscribe: vi.fn(() => () => {})};
}
beforeEach(() => {
  window.history.replaceState(null, '', '/?demo=0&flags=v7Shell,v6Shell,life#/');
  publishAuth(null); publishAuth({id: owner});
  readChanges.mockClear();
});

it.each([0, 120])('shares one initial read, including a valid %s checkpoint, then resumes ordinary polls', async checkpoint => {
  const client = new QueryClient(), data = snapshot(checkpoint), read = vi.fn(async () => data);
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, read), base = api();
  const feed = boot.changes(0);
  expect(read).not.toHaveBeenCalled(); // AuthGate can finish setup before Home mounts.
  const commands = boot.devices(base);
  const [home, settings, registered, waiting, page] = await Promise.all([
    boot.takeHome(), boot.takeSettings(), commands.register(info), commands.pending(device.id), feed,
  ]);
  expect(read).toHaveBeenCalledExactlyOnceWith(info);
  expect(home).toEqual(data.home); expect(settings).toEqual(data.settings);
  expect(registered).toEqual(device); expect(waiting).toEqual([]);
  expect(page).toEqual({changes: [], nextCursor: checkpoint, reset: false});
  expect(base.register).not.toHaveBeenCalled(); expect(base.pending).not.toHaveBeenCalled();
  expect(client.getQueryData(['home'])).not.toHaveProperty('todayWorkspace');
  await commands.pending(device.id);
  await boot.changes(checkpoint);
  expect(base.pending).toHaveBeenCalledExactlyOnceWith(device.id);
  expect(readChanges).toHaveBeenCalledExactlyOnceWith(checkpoint);
  expect(boot.takeHome()).toBeNull(); expect(boot.takeSettings()).toBeNull();
});

it('keeps skipped-history caches stale, including a saved copy hydrated after the boot', async () => {
  const client = new QueryClient(), data = snapshot();
  client.setQueryData(['projects'], ['old path'], {updatedAt: 1});
  client.setQueryData(['settings', 'ui'], {density: 'old preference'}, {updatedAt: 1});
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, async () => data);
  await boot.takeHome(); await boot.changes(0);
  expect(client.getQueryState(['projects'])?.isInvalidated).toBe(true);
  expect(client.getQueryState(['settings', 'ui'])?.isInvalidated).toBe(true);
  expect(client.getQueryState(['settings'])?.isInvalidated).toBe(false);
  expect(client.getQueryState(['home'])?.isInvalidated).toBe(false);
  client.setQueryData(['project', 'logic'], {title: 'saved path'}, {updatedAt: 1});
  boot.invalidateOlder();
  expect(client.getQueryState(['project', 'logic'])?.isInvalidated).toBe(true);
  expect(client.getQueryData(['project', 'logic'])).toEqual({title: 'saved path'});
});

it('waits for in-flight account setup before taking the Home and Settings snapshot', async () => {
  const client = new QueryClient(), data = snapshot(), read = vi.fn(async () => data);
  let finish!: () => void;
  const setup = client.fetchQuery({queryKey: ['bootstrap', owner], queryFn: () =>
    new Promise<Settings>(resolve => {finish = () => resolve(data.settings);})});
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, read);
  const home = boot.takeHome();
  await Promise.resolve();
  expect(read).not.toHaveBeenCalled();
  finish();
  await setup;
  await expect(home).resolves.toEqual(data.home);
  expect(read).toHaveBeenCalledTimes(1);
});

it('does not skip invalidations when navigation wins the startup race', async () => {
  const client = new QueryClient(), read = vi.fn(async () => snapshot());
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, read);
  const feed = boot.changes(0);
  window.history.replaceState(null, '', '/#/life');
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  await feed;
  expect(read).not.toHaveBeenCalled();
  expect(readChanges).toHaveBeenCalledExactlyOnceWith(0);
});

it.each(['hashchange', 'router push'])('does not project a late original boot over a newer Today visit after %s', async navigation => {
  const client = new QueryClient(), data = snapshot();
  let finish!: (value: ReturnType<typeof snapshot>) => void;
  const read = vi.fn(() => new Promise<ReturnType<typeof snapshot>>(resolve => {finish = resolve;}));
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, read);
  const oldHome = boot.takeHome();
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  window.history.replaceState(null, '', '/#/calendar');
  if (navigation === 'hashchange') window.dispatchEvent(new HashChangeEvent('hashchange'));
  else boot.leaveToday(); // createHashRouter pushes do not emit hashchange.
  window.history.replaceState(null, '', '/#/');
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  const key = ['home', 'workspace', owner, authGeneration()];
  const fresh = {...data.home, due: 7};
  client.setQueryData(key, fresh);
  client.setQueryData(['home'], fresh);
  finish(data);
  await oldHome;
  expect(client.getQueryData(key)).toEqual(fresh);
  expect(client.getQueryData(['home'])).toEqual(fresh);
  await boot.changes(0);
  expect(readChanges).toHaveBeenCalledExactlyOnceWith(0);
});

it('retains device delivery claims and acknowledgements for recovered commands', async () => {
  const client = new QueryClient(), base = api();
  const command = {id: '33333333-3333-4333-8333-333333333333', kind: 'open' as const,
    payload: {screen: 'calendar'}, expiresAt: new Date(Date.now() + 60_000).toISOString()};
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, async () => ({...snapshot(), commands: [command]}));
  const commands = boot.devices(base), navigate = vi.fn();
  await commands.register(info);
  await drainDeviceCommands(commands, device.id, {navigate, study: {}, locate: {}} as RunDeps);
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/calendar');
  expect(base.report).toHaveBeenNthCalledWith(1, command.id, 'delivered', undefined, expect.any(String));
  expect(base.report).toHaveBeenNthCalledWith(2, command.id, 'applied', undefined, expect.any(String));
  expect(base.pending).not.toHaveBeenCalled();
});

it.each(['missing', 'offline'])('keeps ordinary device polling available after a %s boot response', async failure => {
  const client = new QueryClient(), base = api();
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, async () => {
    if (failure === 'offline') throw Error('offline');
    return null;
  });
  const commands = boot.devices(base);
  await expect(commands.register(info)).resolves.toEqual(device);
  await expect(commands.pending(device.id)).resolves.toEqual([]);
  await boot.changes(0);
  expect(base.register).toHaveBeenCalledExactlyOnceWith(info);
  expect(base.pending).toHaveBeenCalledExactlyOnceWith(device.id);
  expect(readChanges).toHaveBeenCalledExactlyOnceWith(0);
});

it('fences a late old-account result before seeding data or registering a fallback device', async () => {
  const client = new QueryClient(), base = api();
  let release!: (data: ReturnType<typeof snapshot>) => void;
  const read = vi.fn(() => new Promise<ReturnType<typeof snapshot>>(resolve => {release = resolve;}));
  const boot = createLifeWorkspaceBoot(client, owner, authGeneration(), info, read);
  const home = boot.takeHome()!;
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  publishAuth({id: '44444444-4444-4444-8444-444444444444'});
  release(snapshot());
  await expect(home).rejects.toThrow('Reopen Today for this account');
  expect(client.getQueryData(['home'])).toBeUndefined();
  await expect(boot.devices(base).register(info)).rejects.toThrow('Reopen Today for this account');
  expect(base.register).not.toHaveBeenCalled();
});
