import {lineOn} from '../../ui/line/flag';
import {moneyQuestion,questionOf} from '../../actions/questions';
import {readAmount} from '../../actions/words';
import {looksLikeBrowserSearchSecret} from '../../platform/browser';
import {parseSearchIntent} from './intent';
import { canonicalSearchItem, type SearchItem } from '../../app/v7/searchModel';
import { recentSession, recentStorageKey } from '../../ui/v7/recentScope';
import { readRoomRecent, ROOM_RECENT_KEY } from '../../ui/v7/room';
import type { SearchRow } from './types';

const HISTORY_KEY = 'lemma.v7.search-history';
const SUGGEST_OPENED_KEY = 'lemma.line.suggest-opened';
const LEGACY_RECENT_KEY = 'lemma.v7.recent';
const RECENT_LIMIT = 5;
const COUNT_LIMIT = 500;
export const SEARCH_HISTORY_CHANGED = 'lemma:search-history-changed';

export interface SearchHistory { recents: SearchRow[]; pins: SearchRow[]; openCounts: Record<string, number> }

function readValue(key: string | null): unknown {
  try { return key ? JSON.parse(localStorage.getItem(key) ?? 'null') : null; }
  catch { return null; }
}

const safeInternal = (url: unknown): url is string => typeof url === 'string' && /^\/(?![\/\\])/.test(url)
  && !/[\u0000-\u001f\u007f\\]/.test(url) && url.length <= 2048 && !/^\/money(?:[/?#]|$)/i.test(url);

function safeLink(url: unknown): url is string {
  if (typeof url !== 'string' || !/^https?:\/\/[^/\\\s]/i.test(url) || /[\u0000-\u001f\u007f\\]/.test(url) || url.length > 2048) return false;
  try { const parsed = new URL(url); return !parsed.username && !parsed.password; }
  catch { return false; }
}

export function canRememberSearchRow(row: SearchRow): boolean {
  return row.remember === true && row.group !== 'Money' && !row.id.startsWith('money:')
    && ((row.action.type === 'navigate' && !row.action.state && safeInternal(row.action.to))
      || (row.action.type === 'browser' && !row.action.tabId && safeLink(row.action.url)));
}

/** Apply the same check before either recent store can receive a line.
 * A harmless search can open a result whose title itself is sensitive. */
export function safeBarText(text:string){
  return !!text&&text.length<=300&&!looksLikeBrowserSearchSecret(text)&&!parseSearchIntent(text).privateMoney&&
    !moneyQuestion(text)&&!readAmount(text)&&
    !/\b(?:has|mein|se|ko)\s+(?:₹\s*|rs\.?\s*|inr\s*)?\p{Nd}/iu.test(text);
}

function cleanRow(row: SearchRow): SearchRow | null {
  if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 256 || typeof row.title !== 'string'
    || !row.title.trim() || !row.action || !canRememberSearchRow(row)) return null;
  if (lineOn() && (!safeBarText(row.title) || (typeof row.subtitle==='string' && row.subtitle && !safeBarText(row.subtitle)))) return null;
  const action = row.action.type === 'navigate' ? { type: 'navigate' as const, to: row.action.to }
    : row.action.type === 'browser' ? { type: 'browser' as const, url: row.action.url } : null;
  if (!action) return null;
  return { id: row.id, title: row.title.slice(0, 300), group: action.type === 'browser' ? 'Saved links' : 'Lemma',
    subtitle: typeof row.subtitle === 'string' ? row.subtitle.slice(0, 160) : undefined, score: .7, action, remember: true };
}

function rowsFrom(value: unknown): SearchRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(row => { const clean = cleanRow(row); return clean ? [clean] : []; });
}

function readLegacy(scope: string): SearchRow[] {
  const items = readValue(recentStorageKey(LEGACY_RECENT_KEY, scope));
  return [...(Array.isArray(items) ? items : []), ...readRoomRecent(scope)].flatMap((raw: SearchItem) => {
    if (!raw || typeof raw !== 'object' || raw.group === 'Money' || raw.group === 'Sources') return [];
    const item = canonicalSearchItem(raw);
    const row = cleanRow({ id: item.id, title: item.title, subtitle: item.parent, score: .7, group: 'Lemma',
      action: { type: 'navigate', to: item.to }, remember: true });
    return row ? [row] : [];
  });
}

export function readSearchHistory(session = recentSession()): SearchHistory {
  const stored = readValue(recentStorageKey(HISTORY_KEY, session));
  const history: Partial<SearchHistory> = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  const openCounts = Object.fromEntries(Object.entries(history.openCounts ?? {}).filter(([id, count]) =>
    id.length <= 256 && Number.isSafeInteger(count) && count > 0).slice(0, COUNT_LIMIT));
  const recents = new Map<string, SearchRow>();
  for (const row of [...rowsFrom(history.recents), ...readLegacy(session)]) {
    if (!recents.has(row.id)) recents.set(row.id, row);
  }
  return { recents: [...recents.values()].slice(0, RECENT_LIMIT), pins: rowsFrom(history.pins), openCounts };
}

/** Device choice under the same owner and stale-session rules as search history.
 * Disabling suggestions must never remove a pin, a recent line or a ranking count. */
export function suggestFromOpened(session = recentSession()): boolean {
  return readValue(recentStorageKey(SUGGEST_OPENED_KEY, session)) !== false;
}

export function setSuggestFromOpened(next: boolean, session = recentSession()): boolean {
  if (!lineOn()) return false;
  const key = recentStorageKey(SUGGEST_OPENED_KEY, session);
  if (!key) return false;
  try {
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(SEARCH_HISTORY_CHANGED));
    return true;
  } catch { return false; }
}

export function searchSuggestions(session = recentSession()): SearchHistory {
  const history = readSearchHistory(session);
  return lineOn() && !suggestFromOpened(session) ? { recents: [], pins: history.pins, openCounts: {} } : history;
}

function writeHistory(session: string, history: SearchHistory): void {
  try {
    const key = recentStorageKey(HISTORY_KEY, session);
    if (!key) return;
    localStorage.setItem(key, JSON.stringify(history));
    window.dispatchEvent(new Event(SEARCH_HISTORY_CHANGED));
  } catch { /* Search works without device storage. */ }
}

export function rememberSearchRow(row: SearchRow, session = recentSession()): void {
  const clean = cleanRow(row);
  if (!clean) return;
  const history = readSearchHistory(session);
  const previous = Object.hasOwn(history.openCounts, clean.id) ? history.openCounts[clean.id] : 0;
  history.openCounts = Object.fromEntries([[clean.id, Math.min(5, previous + 1)],
    ...Object.entries(history.openCounts).filter(([id]) => id !== clean.id)].slice(0, COUNT_LIMIT));
  history.recents = [clean, ...history.recents.filter(item => item.id !== clean.id)].slice(0, RECENT_LIMIT);
  writeHistory(session, history);
  if(lineOn())void import('./line/barMemory').then(({rememberOpened})=>rememberOpened(clean,session)).catch(()=>{});
}

export function togglePinnedSearchRow(row: SearchRow, session = recentSession()): boolean {
  const clean = cleanRow(row);
  if (!clean || !recentStorageKey(HISTORY_KEY, session)) return false;
  const history = readSearchHistory(session);
  const added = !history.pins.some(item => item.id === clean.id);
  history.pins = added ? [clean, ...history.pins] : history.pins.filter(item => item.id !== clean.id);
  writeHistory(session, history);
  return added;
}

export function clearSearchHistory(session = recentSession()): void {
  if(lineOn())void import('./line/barMemory').then(({clearBarMemory})=>clearBarMemory(session)).catch(()=>{});
  try {
    for (const base of [HISTORY_KEY, LEGACY_RECENT_KEY, ROOM_RECENT_KEY, ANSWER_KEY]) {
      const key = recentStorageKey(base, session);
      if (key) localStorage.removeItem(key);
    }
    window.dispatchEvent(new Event(SEARCH_HISTORY_CHANGED));
  } catch { /* Storage can be unavailable on restricted devices. */ }
}

const ANSWER_KEY='lemma.line.answers';
export type PinnedAnswer={kind:'answer';query:string};
function pinnable(query:string) {
  // The date is immaterial here: no answer, timestamp, week or result is stored.
  const parsed=questionOf(query,{today:'2000-01-01',clock:'00:00'});
  return !!parsed && parsed.kind!=='spent';
}
export function pinnedAnswers(session=recentSession()):PinnedAnswer[] {
  const rows=readValue(recentStorageKey(ANSWER_KEY,session));
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row):PinnedAnswer[]=>row?.kind==='answer' && typeof row.query==='string' && pinnable(row.query)
    ? [{kind:'answer',query:row.query}] : []);
}

export function pinAnswer(query:string,keep:boolean,session=recentSession()) {
  const key=recentStorageKey(ANSWER_KEY,session);
  if (!key || !pinnable(query)) return false;
  const before=pinnedAnswers(session),after=before.filter(item=>item.query!==query);
  if (keep && before.length!==after.length) return false;
  if (keep) after.unshift({kind:'answer',query});
  try {
    if (after.length) localStorage.setItem(key,JSON.stringify(after));else localStorage.removeItem(key);
    window.dispatchEvent(new Event(SEARCH_HISTORY_CHANGED));
    return true;
  } catch { return false; }
}

export type BarResult='nothing'|'web'|'note'|'answer';
export type BarScope={session:string;private:boolean;money:boolean};
/** Only explicit results reach this hook. Typing a query alone is not an event. */
export async function rememberBarLine(text:string,result:BarResult,scope:BarScope):Promise<void>{
  if(!lineOn()||scope.private||scope.money||scope.session!==recentSession())return;
  try{
    const {rememberResult}=await import('./line/barMemory');
    await rememberResult(text,result,scope);
  }catch{/* Storage can be unavailable. The original action has already finished. */}
}

/** The bar's Forget command keeps both kinds of pin. The existing settings
 * command above intentionally still removes them. */
export function forgetOpened(ids:readonly string[]|'all',session:string){
  const key=recentStorageKey(HISTORY_KEY,session);
  if(!key)throw Error('Reopen the bar.');
  const history=readSearchHistory(session);
  const remove=(id:string)=>ids==='all'||ids.includes(id);
  const removed=history.recents.filter(row=>remove(row.id));
  const counts=history.openCounts;
  for(const base of [LEGACY_RECENT_KEY,ROOM_RECENT_KEY]){
    const source=recentStorageKey(base,session);
    if(!source)continue;
    if(ids==='all'){localStorage.removeItem(source);continue;}
    const rows=readValue(source);
    if(!Array.isArray(rows))continue;
    localStorage.setItem(source,JSON.stringify(rows.filter(item=>item&&typeof item.id==='string'&&
      !remove(canonicalSearchItem(item).id))));
  }
  history.recents=history.recents.filter(row=>!remove(row.id));
  history.openCounts=Object.fromEntries(Object.entries(counts).filter(([id])=>!remove(id)));
  writeHistory(session,history);
  return ()=>{
    if(recentStorageKey(HISTORY_KEY,session)!==key)throw Error('Reopen the bar.');
    const fresh=readSearchHistory(session);
    const restore=removed.filter(row=>!fresh.recents.some(item=>item.id===row.id));
    fresh.recents=[...restore,...fresh.recents].slice(0,RECENT_LIMIT);
    for(const row of restore)if(Object.hasOwn(counts,row.id))fresh.openCounts[row.id]=counts[row.id];
    writeHistory(session,fresh);
  };
}
