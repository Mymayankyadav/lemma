// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

type Method = {name: string; rtype?: string};
const promiseMethod = (name: string): Method => ({name, rtype: 'promise'});

function host(methods: Method[] = [], native = true) {
  const nativePromise = vi.fn<(plugin: string, method: string, options: unknown) => Promise<unknown>>();
  const nativeCallback = vi.fn<(plugin: string, method: string, options: unknown, handler: unknown) => string>(() => 'fixture-listener');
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
afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/lemma/');
  vi.unstubAllGlobals();
});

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

  it('independently discovers the A23 promise methods through the trusted LemmaLife transport', async () => {
    const names = ['browserSearchLocal', 'browserSuggest', 'browserSettingsOpen', 'browserOpenTab'] as const;
    const {runtime, nativePromise} = host(names.map(promiseMethod));
    const {platformPort: {life}} = await import('../../../src/platform/port');
    const url = 'https://example.test/garden';
    const local = {ok: true, results: [{kind: 'tab', url, title: 'Garden'}]};
    const suggestions = {ok: true, suggestions: ['garden design']};
    const success = {ok: true};
    const unavailable = {ok: false, error: 'unsupported'};

    for (const method of names) expect(life.supports(method)).toBe(false);
    await expect(life.browserSearchLocal({q: 'garden', limit: 5})).resolves.toEqual(unavailable);
    await expect(life.browserSuggest({q: 'garden'})).resolves.toEqual(unavailable);
    await expect(life.browserSettingsOpen()).resolves.toEqual(unavailable);
    await expect(life.browserOpenTab({url})).resolves.toEqual(unavailable);
    expect(nativePromise).not.toHaveBeenCalled();

    const methods = names.map(promiseMethod);
    runtime.PluginHeaders.push({name: 'LemmaLife', methods});
    methods[0].rtype = 'callback';
    expect(life.supports('browserSearchLocal')).toBe(false);
    expect(life.supports('browserSuggest')).toBe(true);
    methods[0].rtype = 'promise';
    nativePromise.mockResolvedValueOnce(local).mockResolvedValueOnce(suggestions)
      .mockResolvedValueOnce(success).mockResolvedValueOnce(success);
    for (const method of names) expect(life.supports(method)).toBe(true);
    await expect(life.browserSearchLocal({q: 'garden', limit: 5})).resolves.toEqual(local);
    await expect(life.browserSuggest({q: 'garden'})).resolves.toEqual(suggestions);
    await expect(life.browserSettingsOpen()).resolves.toEqual(success);
    await expect(life.browserOpenTab({url, background: true})).resolves.toEqual(success);
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 5}],
      ['LemmaLife', 'browserSuggest', {q: 'garden'}],
      ['LemmaLife', 'browserSettingsOpen', {}],
      ['LemmaLife', 'browserOpenTab', {url, background: true}],
    ]);

    window.history.replaceState(null, '', '/outside-workspace');
    for (const method of names) expect(life.supports(method)).toBe(false);
    await expect(life.browserSearchLocal({q: 'garden', limit: 5})).resolves.toEqual(unavailable);
    expect(nativePromise).toHaveBeenCalledTimes(4);
  });

  // Capacitor registers a plugin once per page. Exercise the real runtime against one inert page's binding.
  it('preserves typed calls and runs startup with the Android-exported listener pair', async () => {
    const methods = [
      ...['notificationStatus', 'requestNotifications', 'calendarBusy', 'pushToken',
        'shareTake', 'voiceRecognise', 'shareFile', 'checkPermissions'].map(promiseMethod),
      // JSExport omits rtype entirely for the inherited RETURN_NONE methods.
      {name: 'addListener'},
      {name: 'timerPendingActions'},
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
    methods.push({name: 'removeListener'});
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

    const handle = await native.addListener('timerAction', listener);
    expect(nativeCallback).toHaveBeenCalledWith('LemmaNative', 'addListener', {eventName: 'timerAction'}, listener);
    await handle.remove();
    expect(nativeCallback).toHaveBeenCalledWith('LemmaNative', 'removeListener', {
      eventName: 'timerAction', callbackId: 'fixture-listener',
    }, listener);
    expect(listener).not.toHaveBeenCalled();

    const lemmaHeader = runtime.PluginHeaders[0];
    const registration = methods.findIndex(method => method.name === 'addListener');
    const [removed] = methods.splice(registration, 1);
    await expect(native.addListener('timerAction', listener)).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativeCallback).toHaveBeenCalledTimes(2);
    methods.splice(registration, 0, removed);
    Object.assign(runtime, {nativeCallback: undefined});
    await expect(native.addListener('timerAction', listener)).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativeCallback).toHaveBeenCalledTimes(2);
    Object.assign(runtime, {nativeCallback});

    runtime.PluginHeaders = [];
    await expect(native.notificationStatus()).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    await expect(native.addListener('timerAction', listener)).rejects.toMatchObject({code: 'UNIMPLEMENTED'});
    expect(nativePromise).toHaveBeenCalledTimes(8);
    expect(nativeCallback).toHaveBeenCalledTimes(2);

    runtime.PluginHeaders = [lemmaHeader, {name: 'App', methods: [
      {name: 'addListener'}, {name: 'removeListener'},
      ...['getInfo', 'getLaunchUrl', 'toggleBackButtonHandler'].map(promiseMethod),
    ]}];
    nativePromise.mockImplementation(async (plugin, method) => {
      if (plugin === 'App' && method === 'getInfo') return {version: ''};
      if (plugin === 'LemmaNative' && method === 'shareTake') return shares;
      return {};
    });
    nativeCallback.mockClear();
    sessionStorage.setItem('lemma.demo', '1');
    const {writeDevicePref} = await import('../../../src/platform/device');
    writeDevicePref('updateCheckedAt', Date.now());
    writeDevicePref('welcomeSeen', true);
    const fetch = vi.fn(() => Promise.reject(new Error('External fetch disabled in fixture')));
    vi.stubGlobal('fetch', fetch);
    const interval = vi.spyOn(window, 'setInterval').mockReturnValue(1);
    const computedStyle = vi.spyOn(globalThis, 'getComputedStyle');
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    try {
      const {startNative} = await import('../../../src/platform/start');
      await startNative();
      await vi.dynamicImportSettled();
      computedStyle.mockClear();
      await vi.runOnlyPendingTimersAsync();
      expect(computedStyle).toHaveBeenCalledWith(document.body);
      expect(document.getElementById('lemma-native-welcome')).toBeNull();
      const registrations = nativeCallback.mock.calls
        .filter(([plugin, method]) => plugin === 'LemmaNative' && method === 'addListener')
        .map(([, , options]) => options);
      expect(registrations).toEqual([
        {eventName: 'timerAction'}, {eventName: 'shareReceived'}, {eventName: 'pushToken'},
        {eventName: 'timerChanged'}, {eventName: 'moneyObservation'}, {eventName: 'moneyIntakeCoverage'},
      ]);
      expect(nativePromise).toHaveBeenCalledWith('LemmaNative', 'shareTake', undefined);
      expect(nativePromise).toHaveBeenCalledWith('LemmaNative', 'shareTake', {session: 'demo:default'});
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      computedStyle.mockRestore();
      interval.mockRestore();
    }
  });
});
