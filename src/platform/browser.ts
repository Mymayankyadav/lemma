import {useSyncExternalStore} from 'react';
import type {BrowserPeekContext, BrowserPeekContextReady, BrowserPeekOptions, BrowserPeekSetOptions, BrowserPeekState, NativeBrowserActionResult} from './bridge';
import {browserPeekCapabilitySnapshot, canObserveBrowserPeekState, platformPort, subscribeBrowserPeekCapability} from './port';

export {canObserveBrowserPeekState} from './port';

function lifeSupports(method: 'browserOpen' | 'browserSettingsOpen'): boolean {
  try {
    return platformPort.life.supports(method);
  } catch {
    return false;
  }
}

export const browserAvailable = () => lifeSupports('browserOpen');
export const browserPeekAvailable = browserPeekCapabilitySnapshot;
export const resolveBrowserPeekAvailable = () => platformPort.life.supports('browserPeek');
const unavailable = () => false;
const noSubscribe = () => () => {};
export const useBrowserPeekAvailable = (enabled = true) => useSyncExternalStore(
  enabled ? subscribeBrowserPeekCapability : noSubscribe, enabled ? browserPeekAvailable : unavailable, unavailable);
export const browserSettingsAvailable = () => lifeSupports('browserSettingsOpen');

export type BrowserOpenResult = 'opened' | 'unsupported' | 'failed';

/** Keep unsupported hosts distinct from validation or policy refusals, which must not trigger a fallback. */
async function browserAction(call: () => Promise<NativeBrowserActionResult>): Promise<BrowserOpenResult> {
  try {
    const result = await call();
    return result.ok ? 'opened' : result.error === 'unsupported' ? 'unsupported' : 'failed';
  } catch {
    return 'failed';
  }
}

export function openBrowser(url: string): Promise<BrowserOpenResult> {
  if (!browserAvailable()) return Promise.resolve('unsupported');
  return browserAction(() => platformPort.life.browserOpen({url}));
}

function isBrowserPage(url: string): boolean {
  try {
    const page = new URL(url);
    return (page.protocol === 'https:' || page.protocol === 'http:') && !page.username && !page.password;
  } catch {
    return false;
  }
}

export async function browserPeek(options: BrowserPeekOptions): Promise<BrowserOpenResult> {
  if (!await resolveBrowserPeekAvailable()) return 'unsupported';
  if (!isBrowserPage(options.url)) return Promise.resolve('failed');
  return browserAction(async () => {
    const result = await platformPort.life.browserPeek(options);
    if ('ok' in result) return result;
    return result.shown ? {ok: true} : {ok: false, error: 'unavailable'};
  });
}

export const browserPeekSet = (options: BrowserPeekSetOptions) => browserAction(() => platformPort.life.browserPeekSet(options));
export const browserPeekClose = () => browserAction(() => platformPort.life.browserPeekClose());
export const browserSettingsOpen = () => browserAction(() => platformPort.life.browserSettingsOpen());

/** Call only from a user action to review page context. */
export type BrowserPeekContextResult = BrowserPeekContext | 'consent_required' | null;
export async function browserPeekContext(): Promise<BrowserPeekContextResult> {
  try {
    const context = await platformPort.life.browserPeekContext();
    if ('ok' in context && context.error === 'consent_required') return 'consent_required';
    return 'ok' in context || !isBrowserPage(context.url) ? null : context;
  } catch {
    return null;
  }
}

export function subscribeBrowserPeekContextReady(accept: (event: BrowserPeekContextReady) => void): () => void {
  if (!browserPeekAvailable()) return () => {};
  try {
    const listener = platformPort.life.addListener('browserPeekContextReady', accept);
    return () => { try {listener.remove();} catch { /* A disconnected host has no further events. */ } };
  } catch {return () => {};}
}

export function subscribeBrowserPeekState(accept: (state: BrowserPeekState | null) => void): () => void {
  if (!canObserveBrowserPeekState()) return () => {};
  try {
    const listener = platformPort.life.addListener('browserPeekState', accept);
    return () => {
      try { listener.remove(); } catch { /* The host may have disconnected. */ }
    };
  } catch {
    return () => {};
  }
}
