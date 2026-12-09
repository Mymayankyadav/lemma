// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {browserNewTabAvailable, openBrowserNewTab} from '../../../src/platform/browser';
import {installOsL51AndroidBrowser, type BrowserCall, type BrowserTabs} from '../../e2e/helpers/os-l51-android';

type Fixture = Window & {osL51BrowserCalls: BrowserCall[]; osL51BrowserTabs: BrowserTabs};

beforeEach(() => {
  for (const name of ['Capacitor', 'androidBridge', 'osL51BrowserCalls', 'osL51BrowserTabs']) vi.stubGlobal(name, undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('lemma.android.welcomeSeen');
  history.replaceState(null, '', '/lemma/');
});

test.each([23, 24])('dispatches only the atomic New tab method when the host has %i tabs', async count => {
  installOsL51AndroidBrowser({newTab: 'available', tabCount: count});
  const {osL51BrowserCalls, osL51BrowserTabs} = window as Fixture;
  expect(browserNewTabAvailable()).toBe(true);
  expect(osL51BrowserCalls).toEqual([]);
  await expect(openBrowserNewTab()).resolves.toBe(count === 24 ? 'tab_limit' : 'opened');
  expect(osL51BrowserCalls).toEqual([{method: 'browserNewTab', options: {}}]);
  expect(osL51BrowserTabs).toEqual({count: 24, selected: count === 24 ? 'https://example.org/selected' : 'about:blank'});
});

test('an old host with browserOpen alone cannot fall back to its URL or last-tab launcher', async () => {
  installOsL51AndroidBrowser('opened');
  expect(browserNewTabAvailable()).toBe(false);
  await expect(openBrowserNewTab()).resolves.toBe('unsupported');
  expect((window as Fixture).osL51BrowserCalls).toEqual([]);
});

test('requires the trusted Lemma WebView path even when the method is advertised', async () => {
  installOsL51AndroidBrowser({newTab: 'available'});
  history.replaceState(null, '', '/another-app/');
  expect(browserNewTabAvailable()).toBe(false);
  await expect(openBrowserNewTab()).resolves.toBe('unsupported');
  expect((window as Fixture).osL51BrowserCalls).toEqual([]);
});

test('preserves an unsupported response from an advertised method', async () => {
  installOsL51AndroidBrowser({newTab: 'unsupported'});
  expect(browserNewTabAvailable()).toBe(true);
  await expect(openBrowserNewTab()).resolves.toBe('unsupported');
  expect((window as Fixture).osL51BrowserCalls).toEqual([{method: 'browserNewTab', options: {}}]);
});
