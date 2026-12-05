import {useSyncExternalStore} from 'react';

const KEY = 'lemma.life.hide-on-today';
const changed = new EventTarget();
let fallback = false;

function isHidden() {
  try { return localStorage.getItem(KEY) === '1'; }
  catch { return fallback; }
}

export function setHideLifeOnToday(hide: boolean) {
  fallback = hide;
  try { localStorage.setItem(KEY, hide ? '1' : '0'); } catch { /* Retain this visit’s choice. */ }
  changed.dispatchEvent(new Event('change'));
}

function subscribe(notify: () => void) {
  changed.addEventListener('change', notify);
  window.addEventListener('storage', notify);
  return () => {
    changed.removeEventListener('change', notify);
    window.removeEventListener('storage', notify);
  };
}

export function useHideLifeOnToday() {
  return useSyncExternalStore(subscribe, isHidden, () => false);
}
