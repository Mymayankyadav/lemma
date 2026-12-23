import type {DayConflict} from './night';
import {dayBounds} from '../../../lib/effort';
import {dateOf, clock, day, length} from '../../../ui/line/words';
import {localMinute} from '../v7/todayModel';
import {settledNowKind} from '../v7/nextStepModel';

export type Kind = 'block' | 'task' | 'cards' | 'practice' | 'checkpoint' | 'exam' | 'bill' | 'parcel' | 'supply' | 'thought' | 'mail' | 'plan';

export type DayItem = {
  key: string;
  kind: Kind;
  title: string;
  id?: string;
  second?: string;
  at?: string;
  until?: string;
  due?: string;
  minutes?: number;
  subject?: string;
  topic?: string;
  place?: string;
  step?: number;
  steps?: number;
  study?: boolean;
  tutor?: boolean;
  doneAt?: string;
  cancelled?: boolean;
  saved?: boolean;
  arrived?: boolean;
  left?: number;
  list?: string;
  amount?: string;
  sortAt?: string;
  href?: string;
  tick?: boolean;
  version?: number;
};

export type DayFacts = {
  items: readonly DayItem[];
  zone: string;
  clock24h?: boolean;
  now: number;
  current?: string;
  closed?: boolean;
  logged?: number;
  hidden?: boolean;
  blurAmounts?: boolean;
  moneyLocked?: boolean;
  timer?: {key: string; seconds: number; minutes?: number; end?: string; paused?: boolean};
  exam?: {subject: string; date: string; at?: string};
  waiting?: 'calendar' | 'tasks';
  failed?: 'calendar' | 'tasks' | 'cards';
  offline?: {savedAt: string; waiting: number};
  question?: {title: string; reason: string; count: number; href?: string};
  conflict?: DayConflict;
  pageAside?: boolean;
  reading?: {name: string; work?: string; progress: string; href?: string};
  cards?: {name: string; day: string; count: number; session: string};
  due?: {title: string; date: string; left?: number; total?: number; href?: string};
  free?: number;
  justDone?: {title: string; at: number};
  week?: readonly {day: string; minutes: number; secondary?: number}[];
  subjects?: readonly {name: string; minutes: number}[];
  tomorrow?: readonly DayItem[];
  missed?: readonly DayItem[];
  loading?: boolean;
  unavailable?: boolean;
  update?: boolean;
  tooMuch?: boolean;
  capacity?: number;
  windowLeft?: number;
  examStep?: string;
  examCards?: number;
  examMinutes?: number;
  bedtime?: string;
  behind?: number;
  rest?: boolean;
  firstStep?: string;
  intention?: string;
  held?: {item:Thing;index:number};
  yesterdayOpen?: boolean;
  openThoughts?: readonly DayItem[];
  targets?: readonly {key: string; label: string; value: number; max: number}[];
  old?: number;
};
export type Thing = DayItem & {state: 'open' | 'now' | 'done'; tick: boolean; open: string};
export type DayThings = {things: Thing[]; done: number; total: number; now?: Thing};
export const daysApart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const byTime = (value?: string) => value ? Date.parse(value) : Infinity;

function belongs(item: DayItem, date: string, facts: DayFacts, start: number, end: number) {
  if (item.cancelled) return false;
  if (facts.moneyLocked && (item.kind === 'supply' || item.kind === 'bill')) return false;
  const due = item.due ? daysApart(date, item.due) : 0;
  switch (item.kind) {
    case 'block': return !item.at || (byTime(item.at) < end && byTime(item.until) > start);
    case 'task': return item.doneAt ? dateOf(item.doneAt, facts.zone) === date : !!item.due && due >= -7 && due <= 0;
    case 'exam': return item.at ? dateOf(item.at, facts.zone) === date : due === 0;
    case 'bill': return due >= 0 && due <= 3;
    case 'mail': return due === 0 || due === 1;
    case 'parcel': return item.arrived || due === 0;
    case 'supply': return (item.left ?? Infinity) <= 2;
    case 'thought': return !item.at || dateOf(item.at, facts.zone) === date;
    default: return true;
  }
}

function where(item: DayItem, date: string) {
  if (item.href) return item.href;
  const id = encodeURIComponent(item.id ?? item.key);
  switch (item.kind) {
    case 'cards': return '/review?start=1';
    case 'practice': return '/practice?topic=' + id;
    case 'checkpoint': return '/study';
    case 'block': return '/calendar?view=day&date=' + date + '&block=' + id;
    case 'exam': return '/calendar?view=day&date=' + date;
    case 'plan': return '/?view=aim';
    default: return '/?view=thing&kind=' + item.kind + '&id=' + id;
  }
}

function classify(item: DayItem, date: string, facts: DayFacts, now: number): Thing {
  const doneAt = item.doneAt ?? (item.kind === 'exam' && byTime(item.until) <= now ? item.until : undefined);
  const finished = !!doneAt || item.saved || item.kind === 'plan';
  const tick = item.tick ?? (['task', 'parcel', 'bill', 'mail'].includes(item.kind) || item.kind === 'block' && !item.tutor);
  const clean = {...item};
  if (facts.hidden || facts.blurAmounts) delete clean.amount;
  return {...clean, doneAt, tick, open: where(item, date), state: finished ? 'done' : 'open'};
}

/** Only this projection decides which dots exist. All views receive the same ordered rows. */
export function dayThings(facts: DayFacts, now = facts.now): DayThings {
  const date = dateOf(now, facts.zone);
  const range = dayBounds(date, facts.zone);
  const start = Date.parse(range.start), end = Date.parse(range.end);
  const unique = new Map<string, Thing>();
  for (const item of facts.items) {
    if (belongs(item, date, facts, start, end)) unique.set(item.key, classify(item, date, facts, now));
  }
  const things = [...unique.values()];
  const open = things.filter(item => item.state === 'open');
  const block = open.find(item => item.kind === 'block' && byTime(item.at) <= now && byTime(item.until) > now);
  const kind = settledNowKind({active: !!facts.timer, block: !!block, exam: open.some(item => item.kind === 'exam'),
    due: open.some(item => item.kind === 'cards') ? 1 : 0, checkpoint: open.some(item => item.kind === 'checkpoint'),
    localMinute: localMinute(new Date(now), facts.zone), logged: facts.logged ?? 0, closed: !!facts.closed});
  const current = open.find(item => item.key === (facts.timer?.key ?? facts.current))
    ?? (kind === 'block' ? block : open.find(item => item.kind === (kind === 'review' ? 'cards' : kind)));
  if (current) current.state = 'now';
  const rank = {now: 0, open: 1, done: 2};
  const order = (item: Thing) => byTime(item.state === 'done' ? item.doneAt : item.sortAt ?? item.at);
  things.sort((a, b) => rank[a.state] - rank[b.state] || order(a) - order(b));
  return {things, now: current, done: things.length - open.length, total: things.length};
}

export function countWords({total, done}: DayThings, closed = false) {
  if (done && !closed) return done + ' of ' + total + ' done';
  return total + (total === 1 ? ' thing' : ' things') + (closed ? '' : ' today');
}

export function itemTitle(item: DayItem) {
  if (item.kind === 'parcel' && item.place) return item.title + ' at the ' + item.place;
  if (item.kind === 'supply') return 'Buy ' + item.title.toLowerCase();
  if (item.step) return item.title + ', step ' + item.step;
  return item.title;
}

export function itemEnd(item: Thing, facts: DayFacts) {
  const {now, zone, clock24h} = facts;
  if (item.doneAt) return clock(item.doneAt, {zone, clock24h});
  if (item.kind === 'parcel' && item.until) return 'until ' + clock(item.until, {in: 'sentence', zone, clock24h});
  if (item.kind === 'bill') return item.second ?? (item.due ? 'by ' + day(item.due, now, zone) : '');
  if (item.kind === 'supply' && item.list) return item.list + '’s list';
  if (item.kind === 'task' && item.due && item.due < dateOf(now, zone)) return 'since ' + day(item.due, now, zone);
  if (item.at && item.state !== 'now') return clock(item.at, {zone, clock24h});
  return item.minutes ? length(item.minutes) : item.second;
}
