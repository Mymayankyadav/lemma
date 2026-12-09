// @vitest-environment-options {"url":"https://localhost/lemma/"}
import React, {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {readBrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import SettingsV7 from '../../../src/features/settings/v7/SettingsV7';
import {fakeBrowserHost} from '../platform/fakeBrowserHost';

const settingWrites = vi.hoisted(() => vi.fn());
vi.mock('../../../src/data/hooks', () => ({
  useHome: () => ({data: undefined}),
  useSettings: () => ({data: {desiredRetention: 0.9, newPerDay: 20}}),
  useSignOut: () => ({}),
  useSubjects: () => ({data: []}),
  useUpdateSettings: () => ({mutateAsync: settingWrites}),
}));
vi.mock('../../../src/data/usePlanRelease', () => ({usePlanRelease: () => false}));

let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener() {}, removeEventListener() {}}));
  window.history.replaceState(null, '', '/lemma/?flags=miniBrowser');
  document.documentElement.setAttribute('data-v7', '');
  localStorage.clear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.documentElement.removeAttribute('data-v7');
  vi.unstubAllGlobals();
});

const browserLink = () => host.querySelector<HTMLAnchorElement>('a[href="/settings?section=browser"]');
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
const settingsRow = () => [...host.querySelectorAll('button')].find(item => item.textContent?.startsWith('Open links from Lemma in'));

async function mount(path = '/settings') {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><SettingsV7/></MemoryRouter>));
}

async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
}

it('lists Browser settings, saves all three device choices and opens native settings only on tap', async () => {
  const {nativePromise} = fakeBrowserHost();
  await mount();
  expect(browserLink()?.textContent).toBe('BrowserMini browser');
  await click(browserLink());
  expect(host.querySelector('h1')?.textContent).toBe('Browser');
  expect(readBrowserLinkPreference()).toBe('mini');
  for (const [value, label] of [['full', 'Full browser'], ['ask', 'Ask each time'], ['mini', 'Mini browser']]) {
    await click(settingsRow());
    expect([...host.querySelectorAll('[role=radio]')].map(item => item.textContent)).toEqual(['Mini browser', 'Full browser', 'Ask each time']);
    await click(button(label));
    expect(readBrowserLinkPreference()).toBe(value);
    expect(settingsRow()?.textContent).toBe(`Open links from Lemma in${label}`);
  }
  expect(nativePromise).not.toHaveBeenCalled();
  expect(settingWrites).not.toHaveBeenCalled();
  await click(button('Open browser settings'));
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSettingsOpen', {});
});

it('can open native browser settings independently of the mini-browser capability', async () => {
  const {nativePromise} = fakeBrowserHost({methods: ['browserOpen', 'browserSettingsOpen']});
  await mount('/settings?section=browser');
  expect(settingsRow()).toBeUndefined();
  await click(button('Open browser settings'));
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSettingsOpen', {});
});

it('keeps Browser preferences and Search privacy available with both flags enabled', async () => {
  const {nativePromise} = fakeBrowserHost();
  window.history.replaceState(null, '', '/lemma/?flags=miniBrowser,universalSearch');
  await mount();
  expect(browserLink()?.textContent).toBe('BrowserMini browser');
  await click(host.querySelector<HTMLAnchorElement>('a[href="/settings?section=privacy"]'));
  expect(host.querySelector('h1')?.textContent).toBe('Privacy');
  await click(button('Clear search history'));
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Search history cleared on this device.');
  expect(readBrowserLinkPreference()).toBe('mini');
  expect(nativePromise).not.toHaveBeenCalled();
});

it('hides mini choices when the installed native resource is disabled', async () => {
  const {nativePromise, capabilities} = fakeBrowserHost({miniEnabled: false});
  await mount('/settings?section=browser');
  expect(capabilities).toHaveBeenCalledTimes(1);
  expect(settingsRow()).toBeUndefined();
  await click(button('Open browser settings'));
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSettingsOpen', {});
});

it('keeps the browser destination hidden when the flag is off, including a direct route', async () => {
  const {nativePromise, nativeCallback} = fakeBrowserHost();
  window.history.replaceState(null, '', '/lemma/?flags=-miniBrowser');
  await mount('/settings?section=browser');
  expect(host.querySelector('h1')?.textContent).toBe('Settings');
  expect(browserLink()).toBeNull();
  expect(nativePromise).not.toHaveBeenCalled();
  expect(nativeCallback).not.toHaveBeenCalled();
});

it.each(['web', 'ios'])('keeps Settings unchanged on the %s host', async platform => {
  const {nativePromise} = fakeBrowserHost({platform});
  await mount('/settings?section=browser');
  expect(browserLink()).toBeNull();
  expect(settingsRow()).toBeUndefined();
  expect(nativePromise).not.toHaveBeenCalled();
});
