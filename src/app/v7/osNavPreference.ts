import {useSyncExternalStore} from 'react';
import {isFlagOn} from '../../flags';
import {subscribeSurfaceBeta} from '../surfaceBetaPreference';

const KEY = 'lemma.os-navigation';
const changed = new EventTarget();
type Option = 'A' | 'B';
let unsavedChoice: Option | undefined;

function chosen(): Option {
  if (unsavedChoice) return unsavedChoice;
  try { return localStorage.getItem(KEY) === 'A' ? 'A' : 'B'; }
  catch { return 'B'; }
}

export function setOsNavigation(option: Option) {
  try {
    localStorage.setItem(KEY, option);
    unsavedChoice = undefined;
  } catch {
    unsavedChoice = option;
  }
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

export function getOsNavigation(): Option | null {
  return isFlagOn('osNav') ? chosen() : null;
}

export function useOsNavigation() {
  return useSyncExternalStore(subscribe, getOsNavigation, () => null);
}
