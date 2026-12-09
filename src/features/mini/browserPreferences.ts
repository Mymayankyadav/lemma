import {useSyncExternalStore} from 'react';

export type BrowserLinkPreference = 'mini' | 'full' | 'ask';
export const browserLinkLabels: Record<BrowserLinkPreference, string> = {
  mini: 'Mini browser',
  full: 'Full browser',
  ask: 'Ask each time',
};

const key = 'lemma.mini-browser.open-links';
const changed = 'lemma:browser-link-preference-changed';
const defaultPreference = (): BrowserLinkPreference => 'mini';

export function readBrowserLinkPreference(): BrowserLinkPreference {
  try {
    const value = localStorage.getItem(key);
    if (value === 'full' || value === 'ask') return value;
  } catch { /* Use the default if storage is unavailable. */ }
  return defaultPreference();
}

export function setBrowserLinkPreference(value: BrowserLinkPreference): boolean {
  try {
    localStorage.setItem(key, value);
    window.dispatchEvent(new Event(changed));
    return true;
  } catch {
    return false;
  }
}

function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === key || event.key === null) notify(); };
  window.addEventListener('storage', onStorage);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(changed, notify);
  };
}

export const useBrowserLinkPreference = () => useSyncExternalStore(subscribe, readBrowserLinkPreference, defaultPreference);
