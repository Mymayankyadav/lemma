import {platformPort} from './port';

/** Whether the Android host advertises the browser bridge method. */
export function browserAvailable(): boolean {
  try {
    return platformPort.life.supports('browserOpen');
  } catch {
    return false;
  }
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
  try {
    return platformPort.life.supports(newTabMethod);
  } catch {
    return false;
  }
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
export async function openBrowser(url?: string): Promise<BrowserOpenResult> {
  if (!browserAvailable()) return 'unsupported';
  try {
    const result = await platformPort.life.browserOpen(url === undefined ? {} : {url});
    return result.ok ? 'opened' : result.error === 'unsupported' ? 'unsupported' : 'failed';
  } catch {
    return 'failed';
  }
}
