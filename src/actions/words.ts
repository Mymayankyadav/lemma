export {day as dayWords, length as lengthWords} from '../ui/line/words';
import {civilTimeParts} from '../lib/calendar';
import {civilInstant, monthPattern, readCivilDay, shiftDay} from '../features/search/dates';
import {parseMoney} from '../data/money/value';
import {rankSearchRows} from '../features/search/ranking';
import type {SearchRow} from '../features/search/types';
import type {ReadContext, Tense, KnownNames, PathValue, SlotValues} from './types';

export {shiftDay as addDays};
export const joined = (...parts: (string | null | undefined | false | 0)[]) => parts.filter(Boolean).join(', ');
export const first = (text: string) => text ? text[0].toLocaleUpperCase() + text.slice(1) : text;
export const isPast = (date: string, time: string, {today, clock}: Pick<ReadContext, 'clock' | 'today'>) =>
  date < today || (date === today && time <= clock);
const pad = (value: number) => String(value).padStart(2, '0');
export function wall(instant: string | number | Date, zone: string): {date: string; time: string} {
  const p = civilTimeParts(new Date(instant).getTime(), zone);
  return {date: p.year + '-' + pad(p.month) + '-' + pad(p.day), time: pad(p.hour) + ':' + pad(p.minute)};
}

export interface Word<T> {value: T; start: number; end: number}
function word<T>(match: RegExpMatchArray, value: T): Word<T> {
  return {value, start: match.index!, end: match.index! + match[0].length};
}
const small = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve',
  'thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
const numeral = '(?:\\d+|' + small.join('|') + '|(?:' + tens.join('|') + ')(?:[ -](?:' + small.slice(1,10).join('|') + '))?)';
function quantity(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  const [a,b] = text.toLowerCase().split(/[ -]/);
  if (a === 'a' || a === 'an') return 1;
  return small.includes(a) ? small.indexOf(a) : (tens.indexOf(a) + 2) * 10 + (b ? small.indexOf(b) : 0);
}

const lengthPattern = new RegExp('\\b(half (?:an? )?hour|(' + numeral + '|an?)\\s*(hours?|hrs?|h|minutes?|mins?|m|ghante?|ghanta)(?: and a half)?)\\b','i');
export function readLength(text: string): Word<number> | null {
  const m = lengthPattern.exec(text);
  if (!m) return null;
  const minutes = !m[2] ? 30 : quantity(m[2]) * (/^(h|gh)/i.test(m[3]) ? 60 : 1) + (/half$/i.test(m[0]) ? 30 : 0);
  return Number.isSafeInteger(minutes) && minutes > 0 ? word(m, minutes) : null;
}

const weekdays = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const datePattern = new RegExp('\\b(?:today|tomorrow|yesterday|aaj|kal|parso[n]?|(?:next )?(?:' + weekdays.join('|') +
  ')|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:' + monthPattern + ')(?:[ ,]+\\d{4})?)\\b','i');
/** Resolve in civil days. Adding 24 hours to an instant fails on both clock changes. */
export function readDay(text: string, c: Pick<ReadContext,'today'|'clock'>, time?: string, tense: Tense = 'future'): Word<string> | null {
  const m = datePattern.exec(text);
  if (!m) return null;
  const name = m[0].toLowerCase(), sign = tense === 'past' ? -1 : 1;
  if (/^(aaj|kal|parson?)$/.test(name)) return word(m, shiftDay(c.today, sign * (name === 'kal' ? 1 : name === 'aaj' ? 0 : 2)));
  const weekday = weekdays.indexOf(name.replace(/^next /, ''));
  if (weekday === -1) {
    const date = readCivilDay(name, c.today, tense);
    return date ? word(m, date) : null;
  }
  const distance = (7 + sign * (weekday - new Date(civilInstant(c.today)).getUTCDay())) % 7;
  const today = !name.startsWith('next ') && time && (sign > 0 ? time > c.clock : time < c.clock);
  return word(m, shiftDay(c.today, sign * (distance || (today ? 0 : 7))));
}

const hour = '(?:\\d{1,2}|'+small.slice(1,13).join('|')+')';
const timePattern = new RegExp('\\b(?:(at|before|after|till|until|shaam|subah|raat|dopahar|ko)\\s+)?(noon|midnight|'+hour+')(?:[:.]([0-5]\\d))?\\s*(am|pm|baje)?\\b','gi');
export function minuteOfDay(time: string): number {return Number(time.slice(0,2)) * 60 + Number(time.slice(3));}
export function readTime(text: string, clock: string, near?: string, bare = false): Word<string> | null {
  for (const m of text.matchAll(timePattern)) {
    const [whole, prefix, value, minute, suffix] = m.map(s => s?.trim().toLowerCase());
    const named = value === 'noon' || value === 'midnight';
    if (!named && !prefix && !minute && !suffix && !bare) continue;
    const n = named ? value === 'noon' ? 12 : 0 : quantity(value);
    const am = prefix === 'subah' || suffix === 'am';
    const pm = ['shaam','raat','dopahar'].includes(prefix) || suffix === 'pm';
    if (n > 23 || ((am || pm) && (n > 12 || n === 0))) continue;
    const minutes = Number(minute ?? 0);
    let h = n;
    if (am || pm) h = n % 12 + (pm ? 12 : 0);
    else if (n <= 12 && !named && n && !/^0\d/.test(value)) {
      const choices = [n % 12, n % 12 + 12].filter(x => x >= 7 && x <= 22);
      if (near) choices.sort((a,b) => Math.abs(a*60+minutes-minuteOfDay(near)) - Math.abs(b*60+minutes-minuteOfDay(near)));
      h = near ? choices[0] : choices.find(x => x*60 + minutes > minuteOfDay(clock)) ?? choices[0];
    }
    return {value: pad(h) + ':' + pad(minutes), start: m.index!, end: m.index! + whole.length};
  }
  return null;
}

const price = new RegExp('(?<![\\p{L}\\d.,])(?:₹\\s*|(?:rs\\.?|inr)\\s*)?(\\d[\\d,]*(?:\\.\\d+)?k?|'+numeral+')(?![\\p{L}\\d.,])','giu');
/** A number alone, a duration and a price ceiling all stay out of the ledger. */
export function readAmount(text: string, labels: readonly string[] = []): Word<number> | null {
  if (/\b(?:under|below|less than|at most|up to)\s*(?:₹|rs\.?|inr)?\s*\w/i.test(text)) return null;
  const normal = text.toLowerCase();
  const cue = /₹|\b(?:chai|auto|tea|coffee|cash|paid|spent|cost|received|got|bought|income|salary|owes?|diya|mila|rupees?|inr|rs)\b/i.test(text)
    || labels.some(label => label && (' '+normal+' ').includes(' '+label.toLowerCase()+' '));
  if (!cue) return null;
  const numbers = [...text.matchAll(price)].filter(m => !/^\s*(?:mins?|minutes?|m|hours?|h|hrs?|am|pm|baje)\b|^:/i.test(text.slice(m.index!+m[0].length)));
  if (numbers.length !== 1) return null;
  const m = numbers[0];
  try {
    const minor = parseMoney(/^\d/.test(m[1]) ? m[1] : String(quantity(m[1])));
    return minor > 0 ? word(m, minor) : null;
  } catch {return null;}
}

type NameSlot = 'path' | 'place' | 'task' | 'block';
type Named = {field: NameSlot; label: string; value: SlotValues[NameSlot]};
const tokens = (s: string) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)
  ?.filter(w => !['a','an','the','my','of','for','on','to','please'].includes(w)) ?? [];

function names(known: KnownNames, field: NameSlot): Named[] {
  if (field === 'task') return (known.tasks ?? []).map(value => ({field, label: value.title, value}));
  if (field === 'block') return (known.blocks ?? []).map(value => ({field, label: value.title, value}));
  if (field === 'place') return (known.places ?? []).map(value => ({field, label: value.title, value}));
  const paths: Named[] = [];
  for (const p of known.paths ?? []) {
    if (!p.slug || /[/\\]|^\.\.?$/.test(p.slug)) continue;
    const value: PathValue = {title: p.title, slug: p.slug, id: p.id, subjectId: p.subjectId ?? null, step: null};
    paths.push({field, label:p.title, value});
    for (const s of p.steps ?? []) paths.push({field, label:s.title, value: {...value, step:{title:s.title, code:s.code, id:s.id ?? null}}});
  }
  return paths;
}

/** Match beginnings of words only. Search decides order, including its exact-title bonus. */
export function matchNames(query: string, field: NameSlot, c: ReadContext): Named[] {
  const keys = tokens(query);
  if (!keys.length) return [];
  const pronoun = /^it$/i.test(query) && (field === 'block' || field === 'task');
  const found = names(c.known, field), rows: SearchRow[] = [];
  found.forEach(({label}, i) => {
    const words = tokens(label);
    if (!pronoun && !keys.every(key => words.some(w => w.startsWith(key)))) return;
    const score = keys.join(' ') === words.join(' ') ? 1 : words[0]?.startsWith(keys[0]) ? .83 : .78;
    rows.push({id: String(i), title: label, score, group:'Lemma', action:{type:'copy', text:label}});
  });
  const ranked = rankSearchRows(rows, query, {now:c.now});
  return ranked.filter(r => ranked[0].score-r.score < .1).map(row => found[Number(row.id)]);
}
