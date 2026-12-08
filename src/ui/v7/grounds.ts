import {useEffect,useLayoutEffect} from 'react';
import {v7ScreenFor} from '../../app/v7Kit';

/**
 * Quiet Grounds (Lemma background pack): muted, text-free page backgrounds, one per screen and a few for states,
 * each in light (warm paper) and dark (warm graphite), wide and portrait. They are the "Quiet grounds" paper/sky
 * choice (the default with Beta testing) for the warm theme family; every other choice, Reduce effects and the other
 * colour families keep their own page. Decorative only: content stays on solid cards in the quiet middle.
 */
const GROUP = {
  'first-terrace': 'study', 'fore-edge': 'study', 'span-study': 'study', counterprint: 'study', 'spline-bed': 'study', 'constant-period': 'study',
  'folded-watersheds': 'navigation', 'branch-atlas': 'navigation', 'tidal-almanac': 'navigation', 'caustic-index': 'navigation',
  'tension-loom': 'navigation', 'chamber-sequence': 'navigation',
  'courtyard-threshold': 'states', 'unfilled-folio-shelf': 'states', 'fogbound-beacon': 'states', 'tracing-the-contours': 'states',
  'constellated-mend': 'states', 'a-settled-roost': 'states',
  'contour-cairn': 'progress', 'sunday-concertina': 'progress', 'paper-corona': 'progress', 'cedar-braid': 'progress',
  'coin-stack': 'money', 'receipt-ribbon': 'money', 'terraced-field': 'money', waymark: 'money',
  'quiet-hourglass': 'progress', 'bindery-press': 'progress',
} as const;
export type Ground = keyof typeof GROUP;
/** The ground each screen opens on (the pack's own purpose for each design). */
const SCREEN: Record<string, Ground> = {
  today: 'first-terrace', focus: 'constant-period', paths: 'folded-watersheds', path: 'chamber-sequence', checkpoint: 'span-study',
  tutor: 'fore-edge', session: 'fore-edge', card: 'counterprint', cards: 'counterprint', review: 'counterprint', 'review-run': 'counterprint',
  practice: 'counterprint', 'review-done': 'paper-corona', 'close-day': 'a-settled-roost', atlas: 'branch-atlas', calendar: 'tidal-almanac',
  tasks: 'tension-loom', 'plan-proposal': 'tension-loom', inbox: 'caustic-index', progress: 'contour-cairn', log: 'sunday-concertina',
  money: 'cedar-braid', settings: 'bindery-press', 'sign-in': 'courtyard-threshold',
};
export function groundForRoute(pathname: string, search = ''): Ground | undefined {
  const screen = v7ScreenFor(pathname, search);
  if (screen === 'money') {
    const section = pathname.split('/')[2];
    if (!section) return 'coin-stack';
    if (section === 'spend') return 'receipt-ribbon';
    if (section === 'invest') return 'terraced-field';
    if (section === 'decisions') return 'waymark';
  }
  if (screen === 'path' && /[?&]tab=exam\b/.test(search)) return 'quiet-hourglass';
  if (pathname === '/pad' || pathname.startsWith('/pad/')) return 'spline-bed';
  return screen ? SCREEN[screen] : undefined;
}

export function v8GroundForRoute(pathname: string, search = ''): Ground {
  const path = pathname.replace(/\/$/, '');
  if (path === '/sign-in' || path === '/oauth/consent') return 'span-study';
  if (path === '/read' || path.startsWith('/read/')) return 'fore-edge';
  if (path === '/life/weekly' || path === '/life/screen-time') return 'tidal-almanac';
  if (['/life/activity', '/life/phone-data', '/life/health', '/insights/life'].includes(path)) return 'contour-cairn';
  if (path === '/life/mail' || path === '/life/memory') return 'counterprint';
  if (path === '/more' || path === '/life/browser') return 'waymark';
  if (path === '/life' || path.startsWith('/life/')) return 'first-terrace';
  if (path.startsWith('/p/') && new URLSearchParams(search).get('tab') === 'sources') return 'chamber-sequence';
  return groundForRoute(path, search) ?? 'bindery-press';
}

let routeGround: Ground | undefined;
let v8RouteGround: Ground | undefined;
const states: Ground[] = [];
const variants = [['light', 'wide'], ['light', 'portrait'], ['dark', 'wide'], ['dark', 'portrait']] as const;
function paint(ground: Ground | undefined, version: 'v7' | 'v8') {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!ground) {
    root.removeAttribute(`data-${version}-ground`);
    for (const [tone, shape] of variants) root.style.removeProperty(`--${version}-ground-${tone}-${shape}`);
    return;
  }
  root.setAttribute(`data-${version}-ground`, ground);
  const base = import.meta.env.BASE_URL + 'grounds/' + GROUP[ground] + '/' + ground + '/';
  for (const [tone, shape] of variants) root.style.setProperty(`--${version}-ground-${tone}-${shape}`, `url("${base}${shape}-${tone}.svg")`);
}

function apply() {
  const state = states.at(-1);
  paint(state ?? routeGround, 'v7');
  if (v8RouteGround) paint(state ?? v8RouteGround, 'v8');
}
/** The shell keeps the page's ground in step with the route. */
export function useRouteGround(pathname: string, search: string) {
  useEffect(() => {routeGround = groundForRoute(pathname, search); apply();}, [pathname, search]);
}

/** Also used by the standalone OAuth consent entry. */
export function applyV8RouteGround(pathname: string, search = '') {
  v8RouteGround = v8GroundForRoute(pathname, search);
  paint(states.at(-1) ?? v8RouteGround, 'v8');
}

export function clearV8RouteGround() {
  v8RouteGround = undefined;
  paint(undefined, 'v8');
}

/** v8 covers standalone routes as well as the pages in V7Shell. */
export function useV8RouteGround(pathname: string, search: string, enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return;
    applyV8RouteGround(pathname, search);
    return clearV8RouteGround;
  }, [enabled, pathname, search]);
}

/** A state (first run, nothing due, an empty library, an error, offline) shows its own ground while it is on screen. */
export function useStateGround(ground: Ground | undefined) {
  useEffect(() => {
    if (!ground) return;
    states.push(ground); apply();
    return () => {const at = states.lastIndexOf(ground); if (at >= 0) states.splice(at, 1); apply();};
  }, [ground]);
}
