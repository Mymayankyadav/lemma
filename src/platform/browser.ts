import {isFlagOn} from '../flags';
import {BROWSER_SEARCH_LOCAL_LIMIT, type LemmaLifePlugin, type NativeBrowserMatch} from './bridge';
import {platformPort} from './port';

type BrowserSearchMethod = 'browserSearchLocal' | 'browserSuggest' | 'browserSettingsOpen' | 'browserOpenTab';

function supportsBrowserMethod(method: keyof LemmaLifePlugin): boolean {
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

export type BrowserOpenResult = 'opened' | 'unsupported' | 'failed';

type BrowserNewTabResult = BrowserOpenResult | 'tab_limit';
type AtomicTabHost = Window & {
  Capacitor?: {nativePromise(plugin: 'LemmaLife', method: 'browserNewTab', options: Record<string, never>): Promise<unknown>};
};

// This optional extension is separate from the shipped browserOpen contract.
// Reuse the port's native-host, trusted-origin and promise-header checks.
const newTabMethod = 'browserNewTab' as Parameters<typeof platformPort.life.supports>[0];

export function browserNewTabAvailable(): boolean {
  return supportsBrowserMethod(newTabMethod);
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
  try {
    const result = openTab
      ? await platformPort.life.browserOpenTab(background === undefined ? {url} : {url, background})
      : await platformPort.life.browserOpen(url === undefined ? {} : {url});
    return result.ok ? 'opened' : result.error === 'unsupported' ? 'unsupported' : 'failed';
  } catch {
    return 'failed';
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
