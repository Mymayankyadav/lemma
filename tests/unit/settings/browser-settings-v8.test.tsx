// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import '../../../src/data/demo/entry';
import {readBrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import SettingsV7 from '../../../src/features/settings/v7/SettingsV7';
import '../../../src/features/settings/v8/SettingsV8';
import {SnackbarProvider} from '../../../src/ui/v8';
import {fakeBrowserHost} from '../platform/fakeBrowserHost';

let host: HTMLDivElement, root: Root, cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), {matches: false}));
  history.replaceState(null, '', '/lemma/?demo=1&flags=v7Shell,v8Look,miniBrowser');
  localStorage.clear();
  sessionStorage.clear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(path = '/settings') {
  await act(async () => root.render(<QueryClientProvider client={cache}><SnackbarProvider>
    <MemoryRouter initialEntries={[path]}><SettingsV7/></MemoryRouter>
  </SnackbarProvider></QueryClientProvider>));
  await vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
    expect(host.querySelector('.settings-v8')).toBeTruthy();
  });
}

const destination = () => host.querySelector<HTMLSelectElement>('[data-setting-id="browser-link-destination"] select');
const nativeSettings = () => host.querySelector<HTMLButtonElement>('[data-setting-id="open-browser-settings"] button');

async function searchSettings(query: string) {
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, query);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

it('finds the Browser controls through Beta Settings, saves all three choices, undoes an edit and opens native settings on tap', async () => {
  const bridge = fakeBrowserHost();
  await mount();
  const section = host.querySelector<HTMLAnchorElement>('a[href="/settings?section=browser"]');
  expect(section?.textContent).toBe('BrowserMini browser');
  await searchSettings('ask each time');
  const result = host.querySelector<HTMLAnchorElement>('a[href="/settings?section=browser&setting=browser-link-destination"]');
  expect(result?.textContent).toContain('Open links from Lemma in');
  await act(async () => result!.click());
  await expect.poll(() => document.activeElement === destination()).toBe(true);
  const control = destination()!;
  expect([...control.options].map(option => option.text)).toEqual(['Mini browser', 'Full browser', 'Ask each time']);
  expect(control.value).toBe('mini');
  for (const value of ['full', 'ask', 'mini']) {
    await act(async () => {control.value = value;control.dispatchEvent(new Event('change', {bubbles: true}));});
    expect(readBrowserLinkPreference()).toBe(value);
  }
  const undo = [...host.querySelectorAll('button')].find(button => button.textContent === 'Undo');
  expect(undo).toBeDefined();
  await act(async () => undo!.click());
  expect(control.value).toBe('ask');
  expect(readBrowserLinkPreference()).toBe('ask');
  expect(bridge.nativePromise.mock.calls.filter(([, method]) => method === 'browserSettingsOpen')).toEqual([]);
  await act(async () => nativeSettings()!.click());
  expect(bridge.nativePromise.mock.calls.filter(([, method]) => method === 'browserSettingsOpen'))
    .toEqual([['LemmaLife', 'browserSettingsOpen', {}]]);
});

it('opens a direct link when peek-only capability discovery finishes', async () => {
  const bridge = fakeBrowserHost({methods: ['browserPeek']});
  let finish!: (value: unknown) => void;
  bridge.capabilities.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
  await mount('/settings?section=browser');
  expect(destination()).toBeNull();
  await act(async () => finish({ok: true, enabled: true, bridgeVersion: 4, capabilities: {miniBrowser: {available: true, permission: 'not-needed'}}}));
  expect(destination()?.value).toBe('mini');
  expect(nativeSettings()).toBeNull();
});

it('keeps the settings-only native capability independent of mini-browser discovery', async () => {
  const bridge = fakeBrowserHost({methods: ['browserSettingsOpen']});
  await mount();
  await searchSettings('native browser');
  const result = host.querySelector<HTMLAnchorElement>('a[href="/settings?section=browser&setting=open-browser-settings"]');
  expect(result?.textContent).toContain('Open browser settings');
  await act(async () => result!.click());
  await expect.poll(() => document.activeElement === nativeSettings()).toBe(true);
  expect(destination()).toBeNull();
  expect(nativeSettings()?.textContent).toBe('Open browser settings');
  await act(async () => nativeSettings()!.click());
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSettingsOpen', {});
});

it.each(['flag off', 'web', 'ios'])('keeps the Browser section and search actions hidden on %s', async variant => {
  const bridge = fakeBrowserHost({platform: variant === 'flag off' ? 'android' : variant});
  if (variant === 'flag off') history.replaceState(null, '', '/lemma/?demo=1&flags=v7Shell,v8Look,-miniBrowser');
  await mount('/settings?section=browser');
  expect(host.querySelector('h1')?.textContent).toBe('Settings');
  expect(host.querySelector('a[href="/settings?section=browser"]')).toBeNull();
  expect(destination()).toBeNull();
  expect(nativeSettings()).toBeNull();
  await searchSettings('browser');
  expect(host.querySelector('a[href^="/settings?section=browser"]')).toBeNull();
  expect(bridge.capabilities).not.toHaveBeenCalled();
});
