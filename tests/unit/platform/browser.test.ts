// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  browserAvailable, browserLastTabAvailable, browserNewTabAvailable, browserPeek, browserPeekAvailable, browserPeekClose, browserPeekContext, browserPeekSet,
  browserSearchSupported, browserSettingsAvailable, browserSettingsOpen, openBrowser, openBrowserSearchSettings, subscribeBrowserPeekState,
} from '../../../src/platform/browser';
import {platformPort} from '../../../src/platform/port';
import {fakeBrowserHost} from './fakeBrowserHost';

const url = 'https://arxiv.org/search/?query=topology';
const browserOpen = {name: 'browserOpen', rtype: 'promise'};
const lifeBrowser = {name: 'LemmaLife', methods: [browserOpen]};
const browserOpenTab = {name: 'browserOpenTab', rtype: 'promise'};
const browserSettingsHeader = {name: 'browserSettingsOpen', rtype: 'promise'};

function enableLemmaBar() {
  window.history.replaceState(null, '', '?flags=universalSearch');
}

function host(headers = [lifeBrowser], platform = 'android') {
  const nativePromise = vi.fn().mockResolvedValue({ok: true});
  const proxyGet = vi.fn(() => vi.fn());
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => platform !== 'web',
    getPlatform: () => platform,
    nativePromise,
    PluginHeaders: headers,
    Plugins: {LemmaLife: new Proxy({}, {get: proxyGet})},
  });
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  return {nativePromise, proxyGet};
}

afterEach(() => {
  window.history.replaceState(null, '', '/lemma/');
  vi.unstubAllGlobals();
});

describe('the browser adapter', () => {
  it('resumes the last tab by omitting the optional native address', async () => {
    const {nativePromise} = host();
    await expect(openBrowser()).resolves.toBe('opened');
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {});
  });

  it('preserves native refusals and does not invent a last-tab URL', async () => {
    const {nativePromise} = host();
    nativePromise.mockResolvedValueOnce({ok: false, error: 'unsupported'})
      .mockResolvedValueOnce({ok: false, error: 'policy_denied'});
    await expect(openBrowser()).resolves.toBe('unsupported');
    await expect(openBrowser()).resolves.toBe('failed');
    expect(nativePromise.mock.calls.every(call => Object.keys(call[2]).length === 0)).toBe(true);
  });

  it('opens a URL through the advertised Android Life method', async () => {
    const {nativePromise, proxyGet} = host();
    expect(browserAvailable()).toBe(true);
    expect(nativePromise).not.toHaveBeenCalled();
    expect(platformPort.discover()).toEqual({kind: 'unsupported', methods: []});
    await expect(openBrowser(url)).resolves.toBe('opened');
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url});
    expect(proxyGet).not.toHaveBeenCalled();
  });

  it('makes no call without the Life method header even if a proxy or another plugin offers the name', async () => {
    const {nativePromise, proxyGet} = host([{name: 'LemmaNative', methods: [browserOpen]}]);
    expect(browserAvailable()).toBe(false);
    await expect(openBrowser(url)).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
    expect(proxyGet).not.toHaveBeenCalled();
  });

  it('rejects ambiguous Life method headers', async () => {
    const {nativePromise} = host([{name: 'LemmaLife', methods: [browserOpen, browserOpen]}]);
    expect(browserAvailable()).toBe(false);
    await expect(openBrowser(url)).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it('checks the current advertisement before opening a URL', async () => {
    const headers = [lifeBrowser];
    const {nativePromise} = host(headers);
    expect(browserAvailable()).toBe(true);
    headers.pop();
    await expect(openBrowser(url)).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it.each(['web', 'ios'])('keeps the %s host unsupported', async platform => {
    const {nativePromise} = host([lifeBrowser], platform);
    expect(browserAvailable()).toBe(false);
    await expect(openBrowser(url)).resolves.toBe('unsupported');
    await expect(openBrowser()).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it('distinguishes an unsupported host from bridge errors, validation refusals, and invalid replies', async () => {
    const {nativePromise} = host();
    nativePromise.mockRejectedValueOnce(new Error('Browser unavailable'))
      .mockResolvedValueOnce({ok: false, error: 'unsupported'})
      .mockResolvedValueOnce({ok: false, error: 'invalid_request'})
      .mockResolvedValueOnce({ok: false, error: 'policy_denied'})
      .mockResolvedValueOnce({ok: 'true'});
    await expect(openBrowser(url)).resolves.toBe('failed');
    await expect(openBrowser(url)).resolves.toBe('unsupported');
    await expect(openBrowser(url)).resolves.toBe('failed');
    await expect(openBrowser(url)).resolves.toBe('failed');
    await expect(openBrowser(url)).resolves.toBe('failed');
    expect(nativePromise).toHaveBeenCalledTimes(5);
  });

  it('prefers the advertised tab opener for addresses and resumes the last tab through the original opener', async () => {
    enableLemmaBar();
    const {nativePromise} = host([{name: 'LemmaLife', methods: [browserOpen, browserOpenTab]}]);
    expect(browserAvailable()).toBe(true);
    await expect(openBrowser(url)).resolves.toBe('opened');
    await expect(openBrowser(url, {background: true})).resolves.toBe('opened');
    expect(browserLastTabAvailable()).toBe(true);
    await expect(openBrowser()).resolves.toBe('opened');
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife', 'browserOpenTab', {url}],
      ['LemmaLife', 'browserOpenTab', {url, background: true}],
      ['LemmaLife', 'browserOpen', {}],
    ]);
  });

  it('discovers an A23-only host, and keeps the older foreground behavior when the flag is off', async () => {
    const header = {name: 'LemmaLife', methods: [browserOpenTab]};
    const {nativePromise} = host([header]);
    expect(browserAvailable()).toBe(false);
    await expect(openBrowser(url)).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
    header.methods.push(browserOpen);
    await expect(openBrowser(url)).resolves.toBe('opened');
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url});
    header.methods.pop();
    enableLemmaBar();
    expect(browserAvailable()).toBe(true);
    expect(browserLastTabAvailable()).toBe(false);
    expect(browserNewTabAvailable()).toBe(false);
    nativePromise.mockClear();
    await expect(openBrowser()).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
    await expect(openBrowser(url)).resolves.toBe('opened');
    expect(nativePromise).toHaveBeenLastCalledWith('LemmaLife', 'browserOpenTab', {url});
  });

  it('keeps A23 optional on a phone with the original browser opener', async () => {
    enableLemmaBar();
    const {nativePromise} = host();
    await expect(openBrowser(url)).resolves.toBe('opened');
    await expect(openBrowser(url, {background: true})).resolves.toBe('unsupported');
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url});
  });

  it('only opens Search settings through the advertised method while the bar is enabled', async () => {
    const header = {name: 'LemmaLife', methods: [browserSettingsHeader]};
    const {nativePromise} = host([header]);
    expect(browserSearchSupported('browserSettingsOpen')).toBe(false);
    await openBrowserSearchSettings();
    expect(nativePromise).not.toHaveBeenCalled();

    enableLemmaBar();
    expect(browserSearchSupported('browserSettingsOpen')).toBe(true);
    await openBrowserSearchSettings();
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSettingsOpen', {});
    nativePromise.mockRejectedValueOnce(new Error('Settings closed'));
    await expect(openBrowserSearchSettings()).resolves.toBeUndefined();
    header.methods.pop();
    await openBrowserSearchSettings();
    expect(nativePromise).toHaveBeenCalledTimes(2);
  });
});

describe('the mini browser bridge', () => {
  const open = {url, mode: 'dock', from: 'reader'} as const;

  it('dispatches only the exact requests required by the advertised bridge', async () => {
    const {nativePromise} = fakeBrowserHost();
    const context = {title: 'Topology', url, selection: 'A selected phrase'};
    expect(await platformPort.life.supports('browserPeek')).toBe(true);
    expect(browserPeekAvailable()).toBe(true);
    expect(browserSettingsAvailable()).toBe(true);
    expect(nativePromise).not.toHaveBeenCalled();
    await expect(browserPeek(open)).resolves.toBe('opened');
    await expect(browserPeekSet({mode: 'float', size: 'large'})).resolves.toBe('opened');
    await expect(browserPeekSet({mode: 'bubble'})).resolves.toBe('opened');
    await expect(browserPeekClose()).resolves.toBe('opened');
    await expect(browserSettingsOpen()).resolves.toBe('opened');
    nativePromise.mockResolvedValueOnce(context);
    await expect(browserPeekContext()).resolves.toEqual(context);
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife', 'browserPeek', {url, mode: 'dock', from: 'reader'}],
      ['LemmaLife', 'browserPeekSet', {mode: 'float', size: 'large'}],
      ['LemmaLife', 'browserPeekSet', {mode: 'bubble'}],
      ['LemmaLife', 'browserPeekClose', {}],
      ['LemmaLife', 'browserSettingsOpen', {}],
      ['LemmaLife', 'browserPeekContext', {}],
    ]);
  });

  it('checks every capability independently and does not confuse proxy methods with advertisements', async () => {
    const {nativePromise, nativeCallback, headers} = fakeBrowserHost({methods: ['browserOpen', 'addListener']});
    headers[0].methods.push({name: 'browserPeek', rtype: 'callback'});
    const listener = vi.fn();
    const unsubscribe = subscribeBrowserPeekState(listener);
    expect(platformPort.life.supports('addListener')).toBe(false);
    expect(browserPeekAvailable()).toBe(false);
    expect(browserSettingsAvailable()).toBe(false);
    await expect(browserPeek(open)).resolves.toBe('unsupported');
    await expect(browserPeekSet({mode: 'dock'})).resolves.toBe('unsupported');
    await expect(browserPeekClose()).resolves.toBe('unsupported');
    await expect(browserSettingsOpen()).resolves.toBe('unsupported');
    await expect(browserPeekContext()).resolves.toBeNull();
    unsubscribe();
    expect(nativePromise).not.toHaveBeenCalled();
    expect(nativeCallback).not.toHaveBeenCalled();
  });

  it.each(['web', 'ios'])('leaves the %s host untouched even if it advertises the newer methods', async platform => {
    const {nativePromise, nativeCallback} = fakeBrowserHost({platform});
    expect(browserPeekAvailable()).toBe(false);
    expect(browserSettingsAvailable()).toBe(false);
    subscribeBrowserPeekState(vi.fn())();
    await expect(browserPeek(open)).resolves.toBe('unsupported');
    await expect(browserSettingsOpen()).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
    expect(nativeCallback).not.toHaveBeenCalled();
  });

  it('keeps the new methods and event on the trusted Lemma workspace path', async () => {
    const {nativePromise, nativeCallback} = fakeBrowserHost();
    const before = window.location.href;
    try {
      window.history.replaceState(null, '', '/external');
      expect(browserPeekAvailable()).toBe(false);
      expect(browserSettingsAvailable()).toBe(false);
      subscribeBrowserPeekState(vi.fn())();
      await expect(browserPeekContext()).resolves.toBeNull();
      expect(nativePromise).not.toHaveBeenCalled();
      expect(nativeCallback).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, '', before);
    }
  });

  it('allows only an explicit unsupported reply to take the unsupported path', async () => {
    const {nativePromise} = fakeBrowserHost();
    nativePromise.mockRejectedValueOnce(new Error('disconnected'))
      .mockResolvedValueOnce({ok: false, error: 'unsupported'})
      .mockResolvedValueOnce({ok: false, error: 'policy_denied'})
      .mockResolvedValueOnce({shown: false, tabId: 'tab-1'})
      .mockResolvedValueOnce({shown: true})
      .mockResolvedValueOnce({shown: true, tabId: 7});
    await expect(browserPeek(open)).resolves.toBe('failed');
    await expect(browserPeek(open)).resolves.toBe('unsupported');
    for (let attempt = 0; attempt < 4; attempt++) await expect(browserPeek(open)).resolves.toBe('failed');
    await expect(browserPeek({...open, url: 'javascript:void(0)'})).resolves.toBe('failed');
    expect(nativePromise).toHaveBeenCalledTimes(6);
  });

  it('refuses unreadable commands and malformed or unsafe context results', async () => {
    const {nativePromise} = fakeBrowserHost();
    nativePromise.mockRejectedValueOnce(new Error('disconnected'))
      .mockResolvedValueOnce({ok: false, error: 'policy_denied'})
      .mockResolvedValueOnce({title: 'Topology', url, selection: 42})
      .mockResolvedValueOnce({title: 'Topology', url: 'data:text/plain,content'})
      .mockResolvedValueOnce({title: 'Topology', url})
      .mockRejectedValueOnce(new Error('no page'));
    await expect(browserSettingsOpen()).resolves.toBe('failed');
    await expect(browserPeekClose()).resolves.toBe('failed');
    await expect(browserPeekContext()).resolves.toBeNull();
    await expect(browserPeekContext()).resolves.toBeNull();
    await expect(browserPeekContext()).resolves.toEqual({title: 'Topology', url});
    await expect(browserPeekContext()).resolves.toBeNull();
  });

  it('parses native state events and unregisters the listener without reading context', async () => {
    const {nativePromise, nativeCallback, emitBrowserPeekState} = fakeBrowserHost();
    await platformPort.life.supports('browserPeek');
    const register = vi.spyOn(window, 'addEventListener'), unregister = vi.spyOn(window, 'removeEventListener');
    const listener = vi.fn();
    const unsubscribe = subscribeBrowserPeekState(listener);
    const state = {mode: 'dock', tabId: 'tab-1', title: 'Topology', url, loading: false, claude: 'watch'};
    expect(register).toHaveBeenCalledWith('browserPeekState', expect.any(Function));
    const receive = register.mock.calls.find(([event]) => event === 'browserPeekState')![1] as EventListener;
    emitBrowserPeekState(null);
    emitBrowserPeekState({...state, mode: 'unexpected'});
    emitBrowserPeekState({...state, claude: 'drive'});
    emitBrowserPeekState({...state, loading: 'false'});
    emitBrowserPeekState({...state, tabId: ''});
    expect(listener).not.toHaveBeenCalled();
    for (const mode of ['float', 'dock', 'bubble', 'full']) {
      emitBrowserPeekState({...state, mode, selection: 'Never part of the state event'});
      expect(listener).toHaveBeenLastCalledWith({...state, mode});
    }
    emitBrowserPeekState({mode: null, tabId: null, title: null, url: null, loading: false, claude: 'none'});
    expect(listener).toHaveBeenLastCalledWith(null);
    unsubscribe();
    unsubscribe();
    expect(unregister).toHaveBeenCalledWith('browserPeekState', receive);
    expect(nativeCallback).not.toHaveBeenCalled();
    receive(new CustomEvent('browserPeekState', {detail: state}));
    emitBrowserPeekState(state);
    expect(listener).toHaveBeenCalledTimes(5);
    expect(nativePromise).not.toHaveBeenCalled();
    register.mockRestore(); unregister.mockRestore();
  });
});
