import type {BrowserPeekContext, BrowserPeekOptions, BrowserPeekSetOptions, BrowserPeekState, NativeBrowserActionResult} from './bridge';
import {platformPort} from './port';

function lifeSupports(method: Parameters<typeof platformPort.life.supports>[0]): boolean {
  try {
    return platformPort.life.supports(method);
  } catch {
    return false;
  }
}

export const browserAvailable = () => lifeSupports('browserOpen');
export const browserPeekAvailable = () => lifeSupports('browserPeek');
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

export function browserPeek(options: BrowserPeekOptions): Promise<BrowserOpenResult> {
  if (!browserPeekAvailable()) return Promise.resolve('unsupported');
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
export async function browserPeekContext(): Promise<BrowserPeekContext | null> {
  try {
    const context = await platformPort.life.browserPeekContext();
    return 'ok' in context || !isBrowserPage(context.url) ? null : context;
  } catch {
    return null;
  }
}

export function subscribeBrowserPeekState(accept: (state: BrowserPeekState | null) => void): () => void {
  if (!browserPeekAvailable()) return () => {};
  try {
    const listener = platformPort.life.addListener('browserPeekState', accept);
    return () => {
      try { listener.remove(); } catch { /* The host may have disconnected. */ }
    };
  } catch {
    return () => {};
  }
}
