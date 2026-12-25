/** "/" in the bar: go to a place by its path (plan for Today, Bar 7).
 *  One table for the whole app. The web app builds it (wayTable.ts) and hands it to the browser's bar, which is native.
 *  This file is pure: no React, no storage, no network. Its cases stand in ways.test.json; the browser's bar passes the same ones. */

export interface Way {
  /** The whole path, exactly as it is shown: /tutor/linear-algebra */
  readonly path: string;
  /** The plain name, exactly as it is shown. */
  readonly name: string;
  /** Where it leads: an address of the web app (`/calendar?view=week`), `web:<list>` for a list of the browser, or `https://…`. */
  readonly to: string;
  /** Its sign, a name of src/ui/line/iconPaths.tsx. */
  readonly sign: string;
  /** The colour of its field when it is the best place: a name of a fill in line-colours.json (a subject has its own, subjects.ts). Without it: `neel`. */
  readonly tone?: string;
  /** Other words that find it. They are never shown. */
  readonly also?: readonly string[];
  /** When it was opened last on this device, in ms. */
  readonly seen?: number;
}

export interface FoundWays {
  /** What the list shows, from top to bottom, without the best one. */
  readonly rows: readonly Way[];
  /** The coloured field right above the bar. */
  readonly best: Way | null;
  /** What "Open" and Enter take: the path that stands there, or the best one. */
  readonly opens: Way | null;
  /** In place of `opens`: a slash word that does something by itself and is written in full. Only "/read" today. */
  readonly runs: string | null;
  /** Slash words whose first letters are written. Their rows stand above the places. */
  readonly words: readonly string[];
}

const MOST = 12;
const DOES_BY_ITSELF: ReadonlySet<string> = new Set(['read']);
/** Small letters, no accents, every run of other signs one "-". Letters of every script stay as they are. */
const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase()
  .replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{M}\p{N}/]+/gu, '-');

/** The part of a path that belongs to a name: "Rings & Modules" gives "rings-and-modules". */
export const pathPart = (name: string) => fold(name.replaceAll('/', ' ')).replace(/^-+|-+$/g, '') || 'page';

/** Gives every way its own path: the second one with the same path ends in "-2". */
export function ownPaths(ways: readonly Way[]): Way[] {
  const taken = new Set<string>();
  return ways.map(way => {
    let path = way.path;
    for (let n = 2; taken.has(path); n += 1) path = way.path + '-' + n;
    taken.add(path);
    return path === way.path ? way : {...way, path};
  });
}

/** What stands directly inside a place, in the order of the table. "" is the root: the five places. */
export const inside = (table: readonly Way[], path: string) =>
  table.filter(way => way.path.startsWith(path + '/') && !way.path.slice(path.length + 1).includes('/'));

/** Every written word begins a word of the part, in the same order: "alg", "lin-alg" and "linear-al" find "linear-algebra". */
function begins(part: string, letters: string): boolean {
  const wanted = letters.split('-');
  let at = 0;
  for (const word of part.split('-')) if (at < wanted.length && word.startsWith(wanted[at]!)) at += 1;
  return at === wanted.length;
}

function fits(way: Way, wanted: readonly string[]): 0 | 1 | 2 {
  const parts = way.path.slice(1).split('/'), last = wanted[wanted.length - 1]!;
  let from = 0;
  for (const letters of wanted.slice(0, -1)) {
    while (from < parts.length - 1 && !begins(parts[from]!, letters)) from += 1;
    if (from >= parts.length - 1) return 0;
    from += 1;
  }
  if (begins(parts[parts.length - 1]!, last)) return 2;
  return way.also?.some(word => begins(word, last)) ? 1 : 0;
}

/** null: this is no way. The line does not begin with "/", or it is a slash word with something behind it ("/task buy paper"). */
export function findWays(table: readonly Way[], line: string, slashWords: readonly string[] = []): FoundWays | null {
  if (line[0] !== '/') return null;
  const nothing = {rows: [], best: null, opens: null, runs: null, words: []};
  const [, word = '', behind = ''] = /^\/([a-z]+)(\s+\S?)/i.exec(line) ?? [], name = word.toLowerCase();
  if (slashWords.includes(name)) {
    if (behind.trim()) return null;
    if (!DOES_BY_ITSELF.has(name) && !table.some(way => way.path.endsWith('/' + name))) return {...nothing, words: [name]};
  }
  const typed = fold(line.slice(1)).replace(/-+$/, '').replace(/^\/+/, '');
  if (!typed) return {...nothing, rows: inside(table, '')};

  const wanted = typed.split('/').filter((part, index, all) => part || index === all.length - 1).map(part => part.replace(/^-+/, ''));
  if (wanted[wanted.length - 1] === '') {
    const place = table.find(way => way.path === '/' + wanted.slice(0, -1).join('/'))
      ?? findWays(table, '/' + wanted.slice(0, -1).join('/'))?.best ?? null;
    return {...nothing, rows: place ? inside(table, place.path) : [], opens: place};
  }

  const whole = '/' + wanted.join('/');
  const found = table.map((way, order) => ({way, order, fit: fits(way, wanted)})).filter(item => item.fit > 0)
    .sort((a, b) => Number(b.way.path === whole) - Number(a.way.path === whole) || b.fit - a.fit
      || (b.way.seen ?? 0) - (a.way.seen ?? 0) || a.way.path.length - b.way.path.length || a.order - b.order)
    .slice(0, MOST).map(item => item.way);
  const best = found[0] ?? null, only = wanted.length === 1 ? wanted[0]! : null;
  const words = only === null ? [] : slashWords.filter(slash => slash.startsWith(only));
  if (only !== null && DOES_BY_ITSELF.has(only) && slashWords.includes(only) && !best?.path.endsWith('/' + only))
    return {...nothing, rows: [...found].reverse(), runs: only, words: words.filter(slash => slash !== only)};
  return {...nothing, rows: found.slice(1).reverse(), best, opens: best, words};
}

/** What the arrow of a row writes into the bar. */
export const stepInto = (way: Way) => way.path + '/';
