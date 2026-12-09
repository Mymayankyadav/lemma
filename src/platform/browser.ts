import {useSyncExternalStore} from 'react';
import {isFlagOn} from '../flags';
import {BROWSER_SEARCH_LOCAL_LIMIT, type BrowserPeekContext, type BrowserPeekContextReady, type BrowserPeekOptions,
  type BrowserPeekSetOptions, type BrowserPeekState, type NativeBrowserAcknowledgement, type NativeBrowserMatch} from './bridge';
import {browserPeekCapabilitySnapshot, canObserveBrowserPeekState, platformPort, subscribeBrowserPeekCapability} from './port';

export {canObserveBrowserPeekState} from './port';

type BrowserSearchMethod = 'browserSearchLocal' | 'browserSuggest' | 'browserSettingsOpen' | 'browserOpenTab';

function supportsBrowserMethod(method: 'browserOpen' | BrowserSearchMethod): boolean {
  try {
    return platformPort.life.supports(method);
  } catch {
    return false;
  }
}

export function browserSearchSupported(method: BrowserSearchMethod): boolean {
  return isFlagOn('universalSearch') && supportsBrowserMethod(method);
}

/** Whether the Android host advertises a method for opening the browser. */
export function browserAvailable(): boolean {
  return browserSearchSupported('browserOpenTab') || supportsBrowserMethod('browserOpen');
}

export const browserPeekAvailable = browserPeekCapabilitySnapshot;
export const resolveBrowserPeekAvailable = () => platformPort.life.supports('browserPeek');
const unavailable = () => false;
const noSubscribe = () => () => {};
export const useBrowserPeekAvailable = (enabled = true) => useSyncExternalStore(
  enabled ? subscribeBrowserPeekCapability : noSubscribe, enabled ? browserPeekAvailable : unavailable, unavailable);
export const browserSettingsAvailable = () => supportsBrowserMethod('browserSettingsOpen');

export type BrowserOpenResult = 'opened' | 'unsupported' | 'failed';

async function browserAction(call: () => Promise<NativeBrowserAcknowledgement>): Promise<BrowserOpenResult> {
  try {
    const result = await call();
    return result.ok ? 'opened' : result.error === 'unsupported' ? 'unsupported' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Keep unsupported hosts distinct from validation or policy refusals, which must not trigger a fallback. */
export async function openBrowser(url: string, {background}: {background?: boolean} = {}): Promise<BrowserOpenResult> {
  const openTab = browserSearchSupported('browserOpenTab');
  if (!openTab && (background || !supportsBrowserMethod('browserOpen'))) return 'unsupported';
  return browserAction(() => openTab
    ? platformPort.life.browserOpenTab(background === undefined ? {url} : {url, background})
    : platformPort.life.browserOpen({url}));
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

export async function searchBrowserLocal(q: string): Promise<readonly NativeBrowserMatch[]> {
  if (!browserSearchSupported('browserSearchLocal')) return [];
  try {
    const result = await platformPort.life.browserSearchLocal({q, limit: BROWSER_SEARCH_LOCAL_LIMIT});
    return result.ok ? result.results : [];
  } catch {
    return [];
  }
}

export function looksLikeBrowserSearchSecret(query: string): boolean {
  const text = query.normalize('NFKC').trim();
  if (/\p{Nd}{6}/u.test(text) || /^\p{Nd}(?:[\s\p{Pd}]*\p{Nd}){3,7}$/u.test(text)) return true;
  if (/\p{Nd}(?:[\s\p{Pd}.]*\p{Nd}){12}/u.test(text)) return true;
  // Once a code is labelled, suppress suggestions even while its digits are being entered.
  const codeLabel = /\b(?:otp|pin|passcode|cvv|cvc|card[\s\p{P}]+number|(?:one[\s\p{P}]+time|verification|security|login|access|auth|2fa|two[\s\p{P}]+factor)[\s\p{P}]+(?:code|passcode|password|pin))(?=\b|\p{Nd})/iu;
  return codeLabel.test(text) && /\p{Nd}/u.test(text);
}

export async function suggestBrowser(q: string): Promise<readonly string[]> {
  if (!browserSearchSupported('browserSuggest') || looksLikeBrowserSearchSecret(q)) return [];
  try {
    // Native also checks the secret filter and owns the Search suggestions setting.
    const result = await platformPort.life.browserSuggest({q});
    return result.ok ? result.suggestions : [];
  } catch {
    return [];
  }
}

export async function openBrowserSearchSettings(): Promise<void> {
  if (!browserSearchSupported('browserSettingsOpen')) return;
  try {
    await platformPort.life.browserSettingsOpen();
  } catch {
    // Settings availability may have changed since the bar opened.
  }
}
