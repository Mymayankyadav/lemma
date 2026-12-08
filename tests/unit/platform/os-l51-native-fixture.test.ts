import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {browserAvailable, openBrowser} from '../../../src/platform/browser';
import {installOsL51AndroidBrowser, type BrowserCall} from '../../e2e/helpers/os-l51-android';

beforeEach(() => {
  vi.stubGlobal('Capacitor', undefined);
  vi.stubGlobal('androidBridge', undefined);
  vi.stubGlobal('osL51BrowserCalls', undefined);
  localStorage.removeItem('lemma.android.welcomeSeen');
});
afterEach(() => vi.unstubAllGlobals());

describe('the Android Browser E2E host fixture', () => {
  it('is detected by the real adapter and dispatches last-tab and URL opens', async () => {
    installOsL51AndroidBrowser('opened');
    expect(localStorage.getItem('lemma.android.welcomeSeen')).toBe('true');
    expect(browserAvailable()).toBe(true);
    await expect(openBrowser()).resolves.toBe('opened');
    await expect(openBrowser('https://example.org/paper')).resolves.toBe('opened');
    expect((window as unknown as {osL51BrowserCalls: BrowserCall[]}).osL51BrowserCalls).toEqual([
      {method: 'browserOpen', options: {}},
      {method: 'browserOpen', options: {url: 'https://example.org/paper'}},
    ]);
  });

  it.each(['unsupported', 'failed'] as const)('dispatches the native %s reply instead of falling back during detection', async outcome => {
    installOsL51AndroidBrowser(outcome);
    expect(browserAvailable()).toBe(true);
    await expect(openBrowser()).resolves.toBe(outcome);
    expect((window as unknown as {osL51BrowserCalls: BrowserCall[]}).osL51BrowserCalls).toEqual([
      {method: 'browserOpen', options: {}},
    ]);
  });
});
