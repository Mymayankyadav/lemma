import type {Place} from '../../ui/line';

/** OS-L109 · the four places. Everything the older navigation held belongs to one of them (docs/current/OS-L109.md). */
export const LINE_PLACES = [
  {to: '/', label: 'Today'},
  {to: '/study', label: 'Tutor'},
  {to: '/life', label: 'Life'},
  {to: '/browser', label: 'Web'},
] as const satisfies readonly Place[];

const TUTOR = /^\/(?:study|projects|p|s|review|cards|atlas|practice|read|pad)(?:\/|$)|^\/more\/availability\/reader\/?$/;
const LIFE = /^\/(?:life|money|settings|connections|kit)(?:\/|$)|^\/more\/availability\/money\/?$/;
const WEB = /^\/browser(?:\/|$)|^\/life\/(?:browser|web)(?:\/|$)/;

/** The place a screen belongs to. Today holds time (calendar, tasks, progress, goals, the Inbox) and any page Lemma does
 *  not know; Settings belong to Life. */
export function linePlaceFor(path: string): number {
  path = path.split(/[?#]/, 1)[0];
  if (/^\/(?:goals(?:\/|$)|more\/notebook\/?$|insights\/life\/?$)/.test(path)) return 2;
  if (/^\/log(?:\/|$)/.test(path)) return 1;
  return WEB.test(path) ? 3 : LIFE.test(path) ? 2 : TUTOR.test(path) ? 1 : 0;
}

/** The same four for the shell's shortcuts (1–4) and its warm-up. */
export const lineDestinations = LINE_PLACES.map((place, index) => ({...place, match: (path: string) => linePlaceFor(path) === index}));

/** A book and the Pad fill the screen, as before; focus screens never render the frame. */
export const lineFrameHidden = (path: string) => /^\/read\/.+/.test(path) || /^\/pad(?:\/|$)/.test(path);
