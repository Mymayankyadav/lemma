// @vitest-environment-options {"url":"https://localhost/lemma/"}
import React, {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {platformPort} from '../../../src/platform/port';
import {miniBrowserAvailable, openMiniBrowser, readBrowserPeekContext, useBrowserPeekState} from '../../../src/features/mini/browser';
import {setBrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import {MiniBrowserPrompt} from '../../../src/features/mini/MiniBrowserPrompt';
import {fakeBrowserHost} from '../platform/fakeBrowserHost';

const url = 'https://example.org/reading';
const page = {title: 'A reading page', url};
const state = {...page, mode: 'dock', tabId: 'tab-1', loading: false, claude: 'none'};
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/lemma/?flags=miniBrowser');
  document.documentElement.setAttribute('data-v7', '');
  localStorage.clear();
  publishAuth({id: 'owner-a'});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {root.unmount(); publishAuth(null);});
  host.remove();
  document.documentElement.removeAttribute('data-v7');
  vi.unstubAllGlobals();
});

function PromptWithState() {
  const peek = useBrowserPeekState();
  return <><MiniBrowserPrompt/><output>{peek ? `${peek.mode} ${peek.tabId}` : 'closed'}</output></>;
}

async function ask() {
  let opening!: ReturnType<typeof openMiniBrowser>;
  await act(async () => {opening = openMiniBrowser({url, from: 'reader'});});
  expect(host.querySelector('dialog[open] h2')?.textContent).toBe('Open link in');
  return {opening};
}

async function clickChoice(label: string) {
  const button = [...host.querySelectorAll('dialog[open] button')].find(element => element.textContent === label);
  expect(button).toBeDefined();
  await act(async () => {(button as HTMLButtonElement).click();});
}

describe('the workspace mini browser', () => {
  it.each([['tutor', 'dock'], ['reader', 'dock'], ['money', 'float'], ['search', 'float'], ['other', 'float']] as const)(
    'opens a %s link in %s mode by default', async (from, mode) => {
      const {nativePromise} = fakeBrowserHost();
      await platformPort.life.supports('browserPeek');
      expect(miniBrowserAvailable()).toBe(true);
      await expect(openMiniBrowser({url, from})).resolves.toBe('opened');
      expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {url, from, mode});
    },
  );

  it('uses the legacy opener for an older host and a present host with the flag off', async () => {
    const legacy = fakeBrowserHost({methods: ['browserOpen']});
    expect(miniBrowserAvailable()).toBe(false);
    await expect(openMiniBrowser({url, from: 'other'})).resolves.toBe('opened');
    expect(legacy.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url});

    window.history.replaceState(null, '', '/lemma/?flags=-miniBrowser');
    const current = fakeBrowserHost();
    expect(miniBrowserAvailable()).toBe(false);
    await expect(openMiniBrowser({url, from: 'other'})).resolves.toBe('opened');
    expect(current.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url});
  });

  it('reports unsupported for a host with neither browser method', async () => {
    const {nativePromise} = fakeBrowserHost({methods: []});
    await expect(openMiniBrowser({url, from: 'other'})).resolves.toBe('unsupported');
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it('falls back from an explicit unsupported peek and keeps policy refusals and bridge errors terminal', async () => {
    const {nativePromise} = fakeBrowserHost();
    nativePromise.mockResolvedValueOnce({ok: false, error: 'unsupported'});
    await expect(openMiniBrowser({url, from: 'other'})).resolves.toBe('opened');
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife', 'browserPeek', {url, from: 'other', mode: 'float'}], ['LemmaLife', 'browserOpen', {url}],
    ]);
    nativePromise.mockClear().mockResolvedValueOnce({ok: false, error: 'policy_denied'}).mockRejectedValueOnce(new Error('bridge error'));
    await expect(openMiniBrowser({url, from: 'other'})).resolves.toBe('failed');
    await expect(openMiniBrowser({url, from: 'other'})).resolves.toBe('failed');
    expect(nativePromise.mock.calls.map(([, method]) => method)).toEqual(['browserPeek', 'browserPeek']);
  });

  it('uses today’s full browser when selected and treats a Search shortcut as an explicit mini choice', async () => {
    const {nativePromise} = fakeBrowserHost();
    expect(setBrowserLinkPreference('full')).toBe(true);
    await expect(openMiniBrowser({url, from: 'tutor'})).resolves.toBe('opened');
    await expect(openMiniBrowser({url, from: 'search', mode: 'float'})).resolves.toBe('opened');
    expect(nativePromise.mock.calls).toEqual([
      ['LemmaLife', 'browserOpen', {url}], ['LemmaLife', 'browserPeek', {url, from: 'search', mode: 'float'}],
    ]);
  });

  it('can select full mode on a host that advertises only the new opener', async () => {
    const {nativePromise} = fakeBrowserHost({methods: ['browserPeek']});
    expect(setBrowserLinkPreference('full')).toBe(true);
    await expect(openMiniBrowser({url, from: 'tutor'})).resolves.toBe('opened');
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {url, from: 'tutor', mode: 'full'});
  });

  it.each([['Mini browser', 'browserPeek', {url, from: 'reader', mode: 'dock'}], ['Full browser', 'browserOpen', {url}]] as const)(
    'waits for the Ask prompt to choose %s', async (label, method, options) => {
      const {nativePromise} = fakeBrowserHost();
      expect(setBrowserLinkPreference('ask')).toBe(true);
      await act(async () => root.render(<MiniBrowserPrompt/>));
      const {opening} = await ask();
      expect(nativePromise).not.toHaveBeenCalled();
      await clickChoice(label);
      await expect(opening).resolves.toBe('opened');
      expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', method, options);
      expect(host.querySelector('dialog[open]')).toBeNull();
    },
  );

  it('consumes cancellations and drops a pending choice across an account change', async () => {
    const {nativePromise} = fakeBrowserHost();
    setBrowserLinkPreference('ask');
    await act(async () => root.render(<MiniBrowserPrompt/>));
    const first = await ask();
    await clickChoice('Cancel');
    await expect(first.opening).resolves.toBe('cancelled');
    const second = await ask();
    await act(async () => publishAuth({id: 'owner-b'}));
    await expect(second.opening).resolves.toBe('cancelled');
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it('observes the mini window before the Tutor mounts and clears full and closed states', async () => {
    const {nativePromise, emitBrowserPeekState} = fakeBrowserHost();
    await act(async () => root.render(<MiniBrowserPrompt/>));
    await act(async () => emitBrowserPeekState(state));
    await act(async () => root.render(<PromptWithState/>));
    expect(host.querySelector('output')?.textContent).toBe('dock tab-1');
    await act(async () => emitBrowserPeekState({...state, mode: 'bubble'}));
    expect(host.querySelector('output')?.textContent).toBe('bubble tab-1');
    await act(async () => emitBrowserPeekState({...state, mode: 'full'}));
    expect(host.querySelector('output')?.textContent).toBe('closed');
    await act(async () => emitBrowserPeekState(state));
    await act(async () => emitBrowserPeekState({mode: null, tabId: null, title: null, url: null, loading: false, claude: 'none'}));
    expect(host.querySelector('output')?.textContent).toBe('closed');
    expect(nativePromise).not.toHaveBeenCalled();
  });

  it('reads page context on request and drops pending reads after a tab or owner changes', async () => {
    const {nativePromise, emitBrowserPeekState} = fakeBrowserHost();
    const register = vi.spyOn(window, 'addEventListener');
    await act(async () => root.render(<PromptWithState/>));
    const receive = register.mock.calls.find(([event]) => event === 'browserPeekState')![1] as EventListener;
    await act(async () => emitBrowserPeekState(state));
    expect(nativePromise).not.toHaveBeenCalled();
    const context = {...page, selection: 'Review this text'};
    nativePromise.mockResolvedValueOnce(context);
    await expect(readBrowserPeekContext()).resolves.toEqual(context);
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeekContext', {});

    let finish!: (value: typeof context) => void;
    nativePromise.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const previousTab = readBrowserPeekContext();
    await act(async () => emitBrowserPeekState({...state, tabId: 'tab-2'}));
    finish(context);
    await expect(previousTab).resolves.toBeNull();

    nativePromise.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const previousOwner = readBrowserPeekContext();
    await act(async () => publishAuth({id: 'owner-b'}));
    await act(async () => receive(new CustomEvent('browserPeekState', {detail: state})));
    expect(host.querySelector('output')?.textContent).toBe('closed');
    finish(context);
    await expect(previousOwner).resolves.toBeNull();
    register.mockRestore();
  });
});
