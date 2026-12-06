import {useSyncExternalStore} from 'react';
import {isFlagOn} from '../../flags';
import {surfaceBetaEnabled, subscribeSurfaceBeta} from '../surfaceBetaPreference';

const KEY = 'lemma.os-navigation';
const changed = new EventTarget();
type Option = 'A' | 'B';
let fallback: Option = 'A';

function chosen(): Option {
  try { return localStorage.getItem(KEY) === 'B' ? 'B' : 'A'; }
  catch { return fallback; }
}

export function setOsNavigation(option: Option) {
  fallback = option;
  try { localStorage.setItem(KEY, option); } catch { /* Retain the choice during this visit. */ }
  changed.dispatchEvent(new Event('change'));
}

function subscribe(listener: () => void) {
  changed.addEventListener('change', listener);
  window.addEventListener('storage', listener);
  const unsubscribeBeta = subscribeSurfaceBeta(listener);
  return () => {
    changed.removeEventListener('change', listener);
    window.removeEventListener('storage', listener);
    unsubscribeBeta();
  };
}

function navigation(): Option | null {
  if (!isFlagOn('osNav')) return null;
  return surfaceBetaEnabled() ? chosen() : 'A';
}

export function useOsNavigation() {
  return useSyncExternalStore(subscribe, navigation, () => null);
}
