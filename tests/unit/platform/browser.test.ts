// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, describe, expect, it, vi} from 'vitest';
import {browserAvailable, browserLastTabAvailable, browserNewTabAvailable, browserSearchSupported, openBrowser, openBrowserSearchSettings} from '../../../src/platform/browser';
import {platformPort} from '../../../src/platform/port';

const url = 'https://arxiv.org/search/?query=topology';
const browserOpen = {name: 'browserOpen', rtype: 'promise'};
const lifeBrowser = {name: 'LemmaLife', methods: [browserOpen]};
const browserOpenTab = {name: 'browserOpenTab', rtype: 'promise'};
const browserSettingsOpen = {name: 'browserSettingsOpen', rtype: 'promise'};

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
    const header = {name: 'LemmaLife', methods: [browserSettingsOpen]};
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
