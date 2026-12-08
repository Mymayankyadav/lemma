import {isFlagOn} from '../flags';
import {SURFACE_BETA_CHANGED} from '../app/surfaceBetaPreference';
import {applyPaper} from '../ui/v7/paper';
import {applyV8RouteGround,clearV8RouteGround} from '../ui/v7/grounds';

function address() {
  return new URL(window.location.hash.slice(1) || '/', window.location.origin);
}

/** Appearance belongs to the document, including routes outside AppShell. */
export function syncV8Appearance(pathname?: string, search = '') {
  if (typeof document === 'undefined') return;
  const root = document.documentElement, enabled = isFlagOn('v8Look');
  if (!enabled && !root.hasAttribute('data-v8')) return;
  root.toggleAttribute('data-v8', enabled);
  applyPaper();
  if (enabled) {
    const route = pathname === undefined ? address() : {pathname, search};
    applyV8RouteGround(route.pathname, route.search);
  } else clearV8RouteGround();
}

let started = false;
export function bootV8Appearance() {
  if (typeof window === 'undefined') return;
  if (!started) {
    started = true;
    const sync = () => syncV8Appearance();
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    window.addEventListener(SURFACE_BETA_CHANGED, sync);
  }
  syncV8Appearance();
}
