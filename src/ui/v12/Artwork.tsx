import {useSyncExternalStore} from 'react';
import './artwork.css';

/** V12 · artwork comes only from the catalogue (lemma-control assets-v12, v12/frames/assets/art/L####.svg, 4:3; the
 *  shipped scenes' ID, title, alt text and category are in public/artwork/v12/manifest.json, from the catalogue's
 *  source/artwork/manifest.json) and
 *  only in the page body (spec section 10): welcome, sign-in and first use, empty states, a free day, the end of a
 *  round or session, and milestones. Never in a bar, rail, navigation band or sheet head, never behind text or maths,
 *  never in the tutor or a running focus timer. */
export const V12_SCENES = ['L0001', 'L0009', 'L0058', 'L0124', 'L0321', 'L0325', 'L0348', 'L0449', 'L0643', 'L0851',
  'L0870', 'L0883', 'L0950', 'L0975'] as const;
export type V12Scene = typeof V12_SCENES[number];
/** hero 240 (welcome, sign-in, first use, free day, end of a round, milestones), empty 180 (empty and error states). */
export type V12ArtSize = 'hero' | 'empty';

/** The scene each place uses (the frames' own choices). */
export const SCENE_FOR = {
  welcome: 'L0001', firstUse: 'L0001', signIn: 'L0851', freeDay: 'L0348', roundDone: 'L0124', closeDay: 'L0325',
  empty: 'L0321', error: 'L0883', inbox: 'L0009', reader: 'L0058', notFound: 'L0870', money: 'L0449', cards: 'L0643',
  milestone: 'L0975', reflection: 'L0950',
} as const satisfies Record<string, V12Scene>;

const KEY = 'lemma.v12.show-artwork';
const CHANGED = 'lemma:v12-artwork';
let visit: boolean | undefined;

/** Settings > Appearance > Grounds > Show artwork, kept on this device. On by default. */
export function readShowArtwork(): boolean {
  if (visit !== undefined) return visit;
  try {return localStorage.getItem(KEY) !== '0';} catch {return true;}
}
export function applyShowArtwork(on = readShowArtwork()) {
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-v12-artwork-off', !on);
}
export function chooseShowArtwork(on: boolean) {
  try {localStorage.setItem(KEY, on ? '1' : '0'); visit = undefined;} catch {visit = on;}
  applyShowArtwork(on);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED));
}
function subscribe(change: () => void) {
  window.addEventListener(CHANGED, change);
  window.addEventListener('storage', change);
  return () => {window.removeEventListener(CHANGED, change); window.removeEventListener('storage', change);};
}
export function useShowArtwork(): boolean {
  return useSyncExternalStore(subscribe, readShowArtwork, () => true);
}

export function sceneUrl(scene: V12Scene): string {
  return `${import.meta.env.BASE_URL ?? '/'}artwork/v12/${scene}.svg`;
}

/** One catalogue scene in its slot. Decorative: the words beside it carry the meaning, so it has no name. */
export function V12Art({scene, size, className = ''}: {scene: V12Scene; size: V12ArtSize; className?: string}) {
  const shown = useShowArtwork();
  if (!shown) return null;
  return <figure className={`v12-art-slot v12-art-slot-${size} ${className}`.trim()} data-v12-art="slot" aria-hidden="true">
    <img className={`v12-art v12-art-${size}`} src={sceneUrl(scene)} alt="" data-v12-art-id={scene} loading="lazy" decoding="async"
      width={size === 'hero' ? 240 : 180} height={size === 'hero' ? 180 : 135}/>
  </figure>;
}
