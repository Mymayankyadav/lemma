import type {PluginListenerHandle} from '@capacitor/core';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {liveClient} from '../../../src/data/live/client';

const mocks = vi.hoisted(() => ({
  getInfo: vi.fn<() => Promise<{id: string}>>(),
  addListener: vi.fn<(name: string, listener: () => void) => Promise<PluginListenerHandle>>(),
  openBrowser: vi.fn(),
  closeBrowser: vi.fn(),
  removeListener: vi.fn(),
  signInWithOAuth: vi.fn(),
  exchangeCodeForSession: vi.fn(),
}));

vi.mock('@capacitor/app', () => ({App: {getInfo: mocks.getInfo}}));
vi.mock('@capacitor/browser', () => ({Browser: {
  addListener: mocks.addListener, open: mocks.openBrowser, close: mocks.closeBrowser,
}}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({auth: {
  signInWithOAuth: mocks.signInWithOAuth, exchangeCodeForSession: mocks.exchangeCodeForSession,
}})}));

const production = {id: 'io.github.mymayankyadav.lemma', callback: 'io.github.mymayankyadav.lemma://auth/callback'};
const canary = {id: 'io.github.mymayankyadav.lemma.canary', callback: 'io.github.mymayankyadav.lemma.canary://auth/callback'};
const oauthUrl = 'https://auth.example.test/authorize';

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  mocks.getInfo.mockReset().mockResolvedValue({id: production.id});
  mocks.addListener.mockResolvedValue({remove: mocks.removeListener});
  mocks.openBrowser.mockResolvedValue(undefined);
  mocks.closeBrowser.mockResolvedValue(undefined);
  mocks.removeListener.mockResolvedValue(undefined);
  mocks.signInWithOAuth.mockResolvedValue({data: {url: oauthUrl}, error: null});
  mocks.exchangeCodeForSession.mockResolvedValue({error: null});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

it.each([
  {name: 'production', app: production, other: canary},
  {name: 'canary', app: canary, other: production},
])('sends the $name callback and exchanges only a code sent to that app', async ({app, other}) => {
  mocks.getInfo.mockResolvedValue({id: app.id});
  const {nativeSignIn, finishNativeSignIn, RETURN_GRACE_MS} = await import('../../../src/platform/auth');
  const getDb = vi.fn(async () => liveClient());
  const report = vi.fn();
  sessionStorage.setItem('lemma:oauth-return', '#/review');

  await nativeSignIn(liveClient(), report);
  expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'google', options: {redirectTo: app.callback, skipBrowserRedirect: true},
  });
  expect(mocks.openBrowser).toHaveBeenCalledWith({url: oauthUrl, presentationStyle: 'popover'});

  await expect(finishNativeSignIn(`${other.callback}?code=other-code-123`, getDb, report)).resolves.toBe(false);
  expect(mocks.closeBrowser).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();
  expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();

  await expect(finishNativeSignIn(`${app.callback}?code=valid-code-123`, getDb, report)).resolves.toBe(true);
  expect(mocks.closeBrowser).toHaveBeenCalledTimes(1);
  expect(getDb).toHaveBeenCalledTimes(1);
  expect(mocks.exchangeCodeForSession).toHaveBeenCalledExactlyOnceWith('valid-code-123');
  expect(window.location.hash).toBe('#/review');
  expect(mocks.getInfo).toHaveBeenCalledTimes(1);

  vi.useFakeTimers();
  const [event, onFinished] = mocks.addListener.mock.calls[0];
  expect(event).toBe('browserFinished');
  onFinished();
  await vi.advanceTimersByTimeAsync(RETURN_GRACE_MS);
  expect(mocks.removeListener).toHaveBeenCalledTimes(1);
  expect(report).not.toHaveBeenCalled();
});

it('reads the Android app ID once when callback lookups overlap and on later calls', async () => {
  mocks.getInfo.mockResolvedValue({id: canary.id});
  const {getAuthCallback} = await import('../../../src/platform/device');
  expect(mocks.getInfo).not.toHaveBeenCalled();
  await expect(Promise.all([getAuthCallback(), getAuthCallback()])).resolves.toEqual([canary.callback, canary.callback]);
  await expect(getAuthCallback()).resolves.toBe(canary.callback);
  expect(mocks.getInfo).toHaveBeenCalledTimes(1);
});

it('caches the production callback when Android app info fails', async () => {
  mocks.getInfo.mockRejectedValueOnce(new Error('App info unavailable'));
  const {getAuthCallback} = await import('../../../src/platform/device');
  await expect(getAuthCallback()).resolves.toBe(production.callback);
  await expect(getAuthCallback()).resolves.toBe(production.callback);
  expect(mocks.getInfo).toHaveBeenCalledTimes(1);
});

it('keeps the waiting state when the callback carries no code or error', async () => {
  const {nativeSignIn, finishNativeSignIn, RETURN_GRACE_MS, SIGN_IN_DID_NOT_RETURN} = await import('../../../src/platform/auth');
  const getDb = vi.fn(async () => liveClient());
  const report = vi.fn();
  await nativeSignIn(liveClient(), report);
  await expect(finishNativeSignIn(production.callback, getDb, report)).resolves.toBe(true);
  expect(mocks.closeBrowser).not.toHaveBeenCalled();
  expect(getDb).not.toHaveBeenCalled();

  vi.useFakeTimers();
  mocks.addListener.mock.calls[0][1]();
  await vi.advanceTimersByTimeAsync(RETURN_GRACE_MS);
  expect(mocks.removeListener).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledExactlyOnceWith(SIGN_IN_DID_NOT_RETURN);
});

it('keeps the website redirect on the current page without calling the native bridge', async () => {
  vi.stubGlobal('Capacitor', undefined);
  window.history.replaceState(null, '', '/lemma/#/review');
  const {LiveAdapter} = await import('../../../src/data/live/adapter');
  await new LiveAdapter().signIn();
  expect(mocks.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'google', options: {redirectTo: window.location.origin + '/lemma/'},
  });
  expect(sessionStorage.getItem('lemma:oauth-return')).toBe('#/review');

  const {getAuthCallback} = await import('../../../src/platform/device');
  await expect(getAuthCallback()).resolves.toBe(production.callback);
  expect(mocks.getInfo).not.toHaveBeenCalled();
  expect(mocks.openBrowser).not.toHaveBeenCalled();
});
