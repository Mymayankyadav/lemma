import {zonedInput} from '../../features/calendar/block-sheet/blockTime';
import type {ActivityItem, MailMessage} from './feed';

export type LifeActionDraft = {
  title: string;
  date: string;
  time: string;
  place: string;
  link: string;
  durationMinutes: number;
  /** Keep the actual instant when an unchanged wall time occurs twice on a daylight-saving transition. */
  exactAt?: string;
};

export function lifeHttpUrl(input: string): string {
  const value = input.trim();
  if (value.length > 2048 || /[\s\\\u0000-\u001f\u007f]/u.test(value) ||
      !/^https?:\/\/[^/@?#]+(?:[/?#]|$)/i.test(value)) return '';
  try {
    const url = new URL(value);
    return url.username || url.password || url.href.length > 2048 ? '' : url.href;
  } catch {
    return '';
  }
}

function linkFromText(text: string): string {
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    // The mail index deliberately removes addresses and long account numbers.
    // A marker can split the match at "[phone"; it is not a usable destination.
    if (/\[(?:address\]|phone$)/i.test(match[0])) continue;
    let candidate = match[0].replace(/[.,;!?]+$/, '');
    if (candidate.endsWith(')') && !candidate.includes('(')) candidate = candidate.slice(0, -1);
    const link = lifeHttpUrl(candidate);
    if (link) return link;
  }
  return '';
}

function placeFromText(text: string): string {
  const label = /\b(?:(?:venue|location|place|where|course|delivery address|pick[- ]?up location)\s*[:–-]\s*|deliver(?:y|ed|ing)\s+(?:to|at)\s+)([^;\n·]+)/i.exec(text);
  const place = label?.[1].split(/\.\s|\s+https?:\/\/|\s+(?=(?:date|time|starts?|due|eta|link)\s*[:–-])/i)[0].trim();
  if (place && !/^[\[<]|^https?:\/\//i.test(place)) return place.slice(0, 240);
  return /\b(?:room|hall|lab|auditorium|building)\s+(?:[A-Z]{0,5}[- ]?)?\d[\w/-]*\b/i.exec(text)?.[0] ?? '';
}

export function isLifeCivilDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-')) return false;
  const stamp = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date;
}

const monthNames = [
  'Jan(?:uary)?', 'Feb(?:ruary)?', 'Mar(?:ch)?', 'Apr(?:il)?', 'May', 'Jun(?:e)?', 'Jul(?:y)?',
  'Aug(?:ust)?', 'Sep(?:t(?:ember)?)?', 'Oct(?:ober)?', 'Nov(?:ember)?', 'Dec(?:ember)?',
];
const month = '(' + monthNames.join('|') + ')';
const writtenDates = new RegExp('\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+' + month + '|' + month +
  '\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?:[ ,]+(\\d{4}))?\\b', 'gi');
const clockPattern = /^(?:T|\s*[,·]?\s*(?:at\s+)?)(\d{1,2})(?::([0-5]\d))?(?::([0-5]\d(?:\.\d{1,3})?))?\s*(am|pm)?(?=$|(?:Z|UTC|GMT)\b|[^\w])/i;
const explicitDateCue = /\b(?:date|due|deadline|seminar|scheduled|starts?|eta|arriv(?:es|al)|deliver(?:y|ed))\b/i;
const observationCue = /\b(?:published|posted|sent|ordered|received|shipped|updated|created)\s+(?:(?:on|at)\s+)?$/i;
type Schedule = Pick<LifeActionDraft, 'date' | 'time' | 'exactAt'>;

function exactSchedule(at: string, zone: string): Schedule {
  const exactAt = new Date(at).toISOString();
  const wall = zonedInput(exactAt, zone);
  return {date: wall.slice(0, 10), time: wall.slice(11, 16), exactAt};
}

function scheduleAfter(date: string, tail: string, zone: string, allowLocalTime: boolean): Schedule {
  const empty = {date, time: ''};
  const clock = clockPattern.exec(tail);
  if (!clock || (!clock[2] && !clock[4])) return empty;
  const [, rawHour, minute = '00', second = '00', meridiem] = clock;
  const hour = Number(rawHour);
  if (meridiem ? hour < 1 || hour > 12 : hour > 23) return empty;
  const time = String(meridiem ? (hour % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0) : hour).padStart(2, '0') + ':' + minute;
  const suffix = tail.slice(clock[0].length).trimStart().replace(/^\(\s*/, '');
  const offset = /^(?:(?:UTC|GMT)\s*)?([+-](?:[01]\d|2[0-3])):?([0-5]\d)\b/i.exec(suffix);
  const utc = /^(?:Z|UTC|GMT)\b(?!\s*[+-]\d)/i.test(suffix);
  if (offset || utc) {
    const at = date + 'T' + time + ':' + second + (offset ? offset[1] + ':' + offset[2] : 'Z');
    return Number.isFinite(Date.parse(at)) ? exactSchedule(at, zone) : empty;
  }
  // An abbreviation or named zone in a sender's mail does not uniquely specify an instant.
  if (!allowLocalTime || /^(?:[+-]\d|(?:UTC|GMT|[ECMP][SD]?T|IST|JST|KST|HKT|SGT|BST)\b|[A-Za-z_]+\/[A-Za-z_])/i.test(suffix)) return empty;
  return {date, time};
}

function writtenDate(match: RegExpMatchArray, reference: string): string {
  const monthName = (match[2] ?? match[3]).slice(0, 3).toLowerCase();
  const number = monthNames.findIndex(name => name.slice(0, 3).toLowerCase() === monthName) + 1;
  const day = (match[1] ?? match[4]).padStart(2, '0');
  const inYear = (year: number) => String(year) + '-' + String(number).padStart(2, '0') + '-' + day;
  if (match[5]) return inYear(Number(match[5]));
  if (!isLifeCivilDate(reference)) return '';
  const year = Number(reference.slice(0, 4)), anchor = Date.parse(reference);
  return [year, year - 1, year + 1].map(inYear).filter(isLifeCivilDate)
    .sort((a, b) => Math.abs(Date.parse(a) - anchor) - Math.abs(Date.parse(b) - anchor))[0] ?? '';
}

function scheduleInText(texts: string[], reference: string, zone: string, typed: boolean, allowLocalTime: boolean): Schedule {
  const found = texts.flatMap(text => {
    const matches = [
      ...[...text.matchAll(/\b(\d{4}-\d{2}-\d{2})(?=T|\b)/gi)].map(match => ({match, date: match[1]})),
      ...[...text.matchAll(writtenDates)].map(match => ({match, date: writtenDate(match, reference)})),
    ];
    return matches.flatMap(({match, date}) => {
      const before = text.slice(0, match.index).split(/[.;\n]/).at(-1) ?? '';
      if (!isLifeCivilDate(date) || observationCue.test(before) || (!typed && !explicitDateCue.test(before))) return [];
      return [scheduleAfter(date, text.slice(match.index + match[0].length), zone, allowLocalTime)];
    });
  });
  const dates = new Set(found.map(item => item.date));
  if (dates.size !== 1) return {date: '', time: ''};
  const timed = new Map(found.filter(item => item.time).map(item => [item.exactAt ?? item.time, item]));
  if (timed.size === 1) return [...timed.values()][0];
  return {date: found[0].date, time: ''};
}

export function lifeActionDraft(row: ActivityItem | MailMessage, zone: string): LifeActionDraft {
  const mail = 'subject' in row ? row : null;
  const activity = 'subject' in row ? row.activity : row;
  const title = activity?.title || mail?.subject || '';
  const texts = [...new Set([activity?.summary, mail?.snippet, mail?.subject, title].filter((text): text is string => !!text))];
  const referenceAt = mail?.received_at ?? activity?.occurred_at;
  const reference = referenceAt && Number.isFinite(Date.parse(referenceAt)) ? zonedInput(referenceAt, zone).slice(0, 10) : '';
  const precision = activity?.schedule_precision;
  const kind = mail?.mail_kind ?? activity?.kind;
  const typed = kind === 'seminar' || kind === 'deadline' || kind === 'delivery' || kind === 'order';
  let schedule: Schedule;
  if (precision === 'exact' && activity?.occurred_at && Number.isFinite(Date.parse(activity.occurred_at))) {
    schedule = exactSchedule(activity.occurred_at, zone);
  } else if (precision === 'date' && activity?.schedule_date && isLifeCivilDate(activity.schedule_date)) {
    schedule = {date: activity.schedule_date, time: ''};
  } else if (precision === 'unknown' && (kind === 'seminar' || kind === 'deadline')) {
    // The indexer examined the original message and rejected its schedule.
    // A redacted/truncated excerpt cannot overturn that authoritative result.
    schedule = {date: '', time: ''};
  } else {
    schedule = scheduleInText(texts, reference, zone, typed, !precision);
  }
  const link = lifeHttpUrl(row.external_url ?? '') || lifeHttpUrl(activity?.external_url ?? '') ||
    texts.map(linkFromText).find(Boolean) || '';
  return {
    title, ...schedule, link, place: texts.map(placeFromText).find(Boolean) || '',
    durationMinutes: activity?.kind === 'deadline' ? 15 : 60,
  };
}
