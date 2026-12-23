import {isFlagOn} from '../flags';
import {parsePath} from 'react-router';
import {SURFACE_BETA_CHANGED} from '../app/surfaceBetaPreference';
import {applyPaper} from '../ui/v7/paper';
import {applyV8RouteGround,clearV8RouteGround} from '../ui/v7/grounds';
import {applyShowArtwork} from '../ui/v12/Artwork';
import {lineOn} from '../ui/line/flag';
import {loadLineFonts} from '../app/shellFonts';
import {syncThemeColour} from '../app/shellRoot';

function address() {
  // A hash-router path is not a URL authority. Even unusual paths such as //[
  // must reach the router's Not found page rather than fail during appearance boot.
  const {pathname = '/', search = ''} = parsePath(window.location.hash.slice(1) || '/');
  return {pathname, search};
}

function hasGoldenLayout(pathname: string, search: string) {
  const path = pathname.replace(/\/$/, '') || '/';
  const params = new URLSearchParams(search), view = params.get('view');
  const atlas = path === '/atlas' && document.querySelector<HTMLElement>('.v7-atlas[data-view]');
  const pathPage = /^\/p\/[^/]+$/.test(path) && document.querySelector<HTMLElement>('.v7-path[data-path-view]');
  return path === '/' || path === '/focus' || path === '/review/run' ||
    (path === '/atlas' && (atlas ? atlas.dataset.view === 'map' : view !== 'list')) ||
    (path === '/calendar' && (view === null ? !calendarStartsInWeek()?.matches : !['week', 'month', 'agenda'].includes(view))) ||
    Boolean(pathPage && pathPage.dataset.pathView === 'map');
}

// Match the Calendar view selected at this breakpoint when the URL has no view.
const calendarStartsInWeek = () => typeof matchMedia === 'function' ? matchMedia('(min-width: 1100px)') : undefined;

/** Appearance belongs to the document, including routes outside AppShell. */
export function syncV8Appearance(pathname?: string, search = '') {
  if (typeof document === 'undefined') return;
  const root = document.documentElement, enabled = isFlagOn('v8Look');
  if (!enabled && !root.hasAttribute('data-v8')) return;
  root.toggleAttribute('data-v8', enabled);
  // V12: v12 builds on the v8 components, so it never applies without them.
  root.toggleAttribute('data-v12', enabled && isFlagOn('v12Look'));
  if (enabled && isFlagOn('v12Look')) applyShowArtwork();
  // OS-L109: the new look re-points the v12 and v8 roles (src/styles/line-tokens.css) and brings its own typefaces.
  const line = lineOn(), had = root.hasAttribute('data-line');
  root.toggleAttribute('data-line', line);
  if (line) loadLineFonts();
  if (line !== had) syncThemeColour(root);
  applyPaper();
  if (enabled) {
    const route = pathname === undefined ? address() : {pathname, search};
    root.toggleAttribute('data-v8-screen', route.pathname !== '/kit' && !hasGoldenLayout(route.pathname, route.search));
    applyV8RouteGround(route.pathname, route.search);
  } else {
    root.removeAttribute('data-v8-screen');
    clearV8RouteGround();
  }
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
    calendarStartsInWeek()?.addEventListener('change', sync);
  }
  syncV8Appearance();
}
