import {useSyncExternalStore} from 'react';
import {isFlagOn} from '../flags';
import {BROWSER_SEARCH_LOCAL_LIMIT, type BrowserPeekContext, type BrowserPeekContextReady, type BrowserPeekOptions,
  type BrowserPeekSetOptions, type BrowserPeekState, type NativeBrowserAcknowledgement, type NativeBrowserMatch} from './bridge';
import {browserPeekCapabilitySnapshot, canObserveBrowserPeekState, platformPort, subscribeBrowserPeekCapability} from './port';
import type {NativeBrowserSite,NativeBrowserWayPage} from './bridge';
import {lineOn} from '../ui/line/flag';
import {recentSession} from '../ui/v7/recentScope';
import {placesSessionReady} from './places';

export {canObserveBrowserPeekState} from './port';

type BrowserSearchMethod = 'browserSearchLocal' | 'browserSuggest' | 'browserSettingsOpen' | 'browserOpenTab';

function supportsBrowserMethod(method: 'browserOpen' | 'browserNewTab' | BrowserSearchMethod): boolean {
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
  return browserSearchSupported('browserOpenTab') || browserLastTabAvailable();
}

/** The last tab can be resumed only through the original browser opener. */
export function browserLastTabAvailable(): boolean {
  return supportsBrowserMethod('browserOpen');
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

type BrowserNewTabResult = BrowserOpenResult | 'tab_limit';
type AtomicTabHost = Window & {
  Capacitor?: {nativePromise(plugin: 'LemmaLife', method: 'browserNewTab', options: Record<string, never>): Promise<unknown>};
};

// This optional extension is separate from the shipped browserOpen contract.
// Reuse the port's native-host, trusted-origin and promise-header checks.
export function browserNewTabAvailable(): boolean {
  return supportsBrowserMethod('browserNewTab');
}

/** The host creates a tab atomically or refuses while keeping the selected page. */
export async function openBrowserNewTab(): Promise<BrowserNewTabResult> {
  if (!browserNewTabAvailable()) return 'unsupported';
  try {
    const result = await (window as AtomicTabHost).Capacitor?.nativePromise('LemmaLife', 'browserNewTab', {});
    if (!result || typeof result !== 'object' || Array.isArray(result)) return 'failed';
    if ('ok' in result && result.ok === true) return 'opened';
    if ('ok' in result && result.ok === false && 'error' in result) {
      if (result.error === 'tab_limit' || result.error === 'unsupported') return result.error;
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

/** Omitting the address resumes the personal browser's last tab. Refusals never trigger a fallback. */
export async function openBrowser(url?: string, {background}: {background?: boolean} = {}): Promise<BrowserOpenResult> {
  const openTab = url !== undefined && browserSearchSupported('browserOpenTab');
  if (!openTab && (background || !browserLastTabAvailable())) return 'unsupported';
  return browserAction(() => openTab
    ? platformPort.life.browserOpenTab(background === undefined ? {url} : {url, background})
    : platformPort.life.browserOpen(url === undefined ? {} : {url}));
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

/** A partial or old host keeps only the ordinary Web place. */
export function browserWayAvailable():boolean{
  if(!lineOn()||!placesSessionReady())return false;
  try{return platformPort.discover().methods.includes('placesSet')&&platformPort.life.supports('browserWay');}
  catch{return false;}
}
export async function browserWaySites():Promise<readonly NativeBrowserSite[]>{
  if(!browserWayAvailable())return [];
  const session=recentSession();
  try{
    const reply=await platformPort.life.browserWay({action:'list'});
    return recentSession()===session&&placesSessionReady()&&'sites' in reply?reply.sites:[];
  }catch{return [];}
}
export async function openBrowserWay(page:NativeBrowserWayPage):Promise<BrowserOpenResult>{
  if(!browserWayAvailable())return Promise.resolve('unsupported');
  const session=recentSession();
  const outcome=await browserAction(async()=>{
    const result=await platformPort.life.browserWay({action:'open',page});
    return 'ok' in result?result:{ok:false,error:'unavailable'};
  });
  return recentSession()===session&&placesSessionReady()?outcome:'failed';
}
