import {isFlagOn} from '../flags';
import {parsePath} from 'react-router';
import {SURFACE_BETA_CHANGED} from '../app/surfaceBetaPreference';
import {applyPaper} from '../ui/v7/paper';
import {applyV8RouteGround,clearV8RouteGround} from '../ui/v7/grounds';

function address() {
  // A hash-router path is not a URL authority. Even unusual paths such as //[
  // must reach the router's Not found page rather than fail during appearance boot.
  const {pathname = '/', search = ''} = parsePath(window.location.hash.slice(1) || '/');
  return {pathname, search};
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
