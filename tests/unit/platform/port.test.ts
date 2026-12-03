import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

type Method = {name: string; rtype: string};
const promiseMethod = (name: string): Method => ({name, rtype: 'promise'});

function host(methods: Method[] = [], native = true) {
  const nativePromise = vi.fn<(plugin: string, method: string, options: unknown) => Promise<unknown>>();
  const nativeCallback = vi.fn(() => 'fixture-listener');
  const bridgePost = vi.fn();
  const runtime = {
    isNativePlatform: () => native,
    getPlatform: () => native ? 'android' : 'web',
    PluginHeaders: [{name: 'LemmaNative', methods}],
    Plugins: {},
    nativePromise,
    nativeCallback,
  };
  vi.stubGlobal('Capacitor', runtime);
  vi.stubGlobal('androidBridge', native ? {postMessage: bridgePost} : undefined);
  return {runtime, nativePromise, nativeCallback, bridgePost};
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('PlatformPort v1', () => {
  it('leaves the web unbound even when the proxy and a native-looking header are present', async () => {
    const {runtime, nativePromise, bridgePost} = host([promiseMethod('notificationStatus')], false);
    const proxyGet = vi.fn(() => vi.fn());
    Object.assign(runtime, {Plugins: {LemmaNative: new Proxy({}, {get: proxyGet})}});
    const {platformPort} = await import('../../../src/platform/port');
    const native = await platformPort.native();
    expect(platformPort.version).toBe(1);
    expect(platformPort.discover()).toEqual({kind: 'unsupported', methods: []});
    await expect(native.notificationStatus()).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(proxyGet).not.toHaveBeenCalled();
    expect(nativePromise).not.toHaveBeenCalled();
    expect(bridgePost).not.toHaveBeenCalled();
  });

  it('keeps an offline Android shell without a LemmaNative header unbound', async () => {
    const {runtime, nativePromise, nativeCallback, bridgePost} = host();
    runtime.PluginHeaders = [{name: 'OfflinePad', methods: [promiseMethod('notificationStatus')]}];
    const {platformPort} = await import('../../../src/platform/port');
    const {requestNotificationPermission} = await import('../../../src/platform/permissions');
    const {deviceBusyBlocks} = await import('../../../src/platform/calendar');
    const {writeDevicePref} = await import('../../../src/platform/device');
    writeDevicePref('calendarSync', true);
    writeDevicePref('busyCalendars', ['fixture-calendar']);

    expect(platformPort.discover()).toEqual({kind: 'unsupported', methods: []});
    expect(await requestNotificationPermission()).toBe('unsupported');
    expect(await deviceBusyBlocks('2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 'UTC')).toEqual([]);
    expect(nativePromise).not.toHaveBeenCalled();
    expect(nativeCallback).not.toHaveBeenCalled();
    expect(bridgePost).not.toHaveBeenCalled();
  });

  it('refuses ambiguous or incompatible registrations without using a generic descriptor', async () => {
    const {runtime, nativePromise} = host([promiseMethod('notificationStatus')]);
    const {platformPort} = await import('../../../src/platform/port');
    runtime.PluginHeaders.push(runtime.PluginHeaders[0]);
    expect(platformPort.discover().kind).toBe('unsupported');
    runtime.PluginHeaders.pop();
    runtime.PluginHeaders[0].methods[0].rtype = 'incompatible';
    Object.assign(runtime, {platformPort: {version: 2, methods: ['notificationStatus']}});
    expect(platformPort.discover().kind).toBe('unsupported');
    const native = await platformPort.native();
    await expect(native.notificationStatus()).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativePromise).not.toHaveBeenCalled();
  });

  // Capacitor registers a plugin once per page. Exercise the real runtime against one inert page's binding.
  it('preserves typed operations, caller fallbacks and the paired listener through the real Capacitor proxy', async () => {
    const methods = [
      ...['notificationStatus', 'requestNotifications', 'calendarBusy', 'pushToken',
        'shareTake', 'voiceRecognise', 'shareFile', 'checkPermissions'].map(promiseMethod),
      {name: 'addListener', rtype: 'none'},
    ];
    const {runtime, nativePromise, nativeCallback} = host(methods);
    const {platformPort} = await import('../../../src/platform/port');
    const {requestNotificationPermission} = await import('../../../src/platform/permissions');
    const {shareFile} = await import('../../../src/platform/files');
    const stillCurrent = vi.fn(() => {
      expect(Object.hasOwn(runtime.Plugins, 'LemmaNative')).toBe(true);
      return false;
    });
    const file = new Blob(['Synthetic fixture'], {type: 'text/plain'});
    expect(await shareFile(file, 'fixture.txt', 'Fixture', stillCurrent)).toBe(false);
    expect(stillCurrent).toHaveBeenCalledTimes(1);
    expect(nativePromise).not.toHaveBeenCalled();

    const native = await platformPort.native();
    const listener = vi.fn();
    await expect(native.addListener('pushToken', listener)).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativeCallback).not.toHaveBeenCalled();
    methods.push({name: 'removeListener', rtype: 'none'});
    expect(platformPort.discover()).toEqual({
      kind: 'legacy-android',
      methods: ['notificationStatus', 'requestNotifications', 'calendarBusy', 'shareTake',
        'voiceRecognise', 'shareFile', 'pushToken', 'addListener'],
    });
    expect(Object.hasOwn(native, 'checkPermissions')).toBe(false);
    expect(Object.hasOwn(native, 'then')).toBe(false);

    const denied = {permission: 'denied', exactAlarms: false, channelsBlocked: []};
    const busy = {busy: []};
    const push = {configured: false, token: null};
    const shares = {items: []};
    const cancelled = {text: null};
    nativePromise.mockResolvedValueOnce(denied).mockResolvedValueOnce(busy)
      .mockResolvedValueOnce(push).mockResolvedValueOnce(shares).mockResolvedValueOnce(cancelled);
    expect(await native.notificationStatus()).toBe(denied);
    const range = {from: 1, to: 2, calendarIds: ['fixture-calendar']};
    expect(await native.calendarBusy(range)).toBe(busy);
    expect(nativePromise).toHaveBeenCalledWith('LemmaNative', 'calendarBusy', range);
    expect(await native.pushToken()).toBe(push);
    expect(await native.shareTake()).toBe(shares);
    expect(await native.voiceRecognise({prompt: 'Synthetic fixture'})).toBe(cancelled);
    await expect(native.timerPendingActions()).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativePromise).toHaveBeenCalledTimes(5);

    const refusal = Object.assign(new Error('Synthetic refusal'), {code: 'UNAVAILABLE'});
    nativePromise.mockRejectedValueOnce(refusal).mockResolvedValueOnce({permission: 'denied'}).mockRejectedValueOnce(refusal);
    await expect(native.requestNotifications()).rejects.toBe(refusal);
    expect(await requestNotificationPermission()).toBe('denied');
    expect(await requestNotificationPermission()).toBe('unsupported');

    const handle = await native.addListener('pushToken', listener);
    expect(nativeCallback).toHaveBeenCalledWith('LemmaNative', 'addListener', {eventName: 'pushToken'}, listener);
    await handle.remove();
    expect(nativeCallback).toHaveBeenCalledWith('LemmaNative', 'removeListener', {
      eventName: 'pushToken', callbackId: 'fixture-listener',
    }, listener);
    expect(listener).not.toHaveBeenCalled();

    runtime.PluginHeaders = [];
    await expect(native.notificationStatus()).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativePromise).toHaveBeenCalledTimes(8);
  });
});
