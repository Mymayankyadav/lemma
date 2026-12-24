import {canonicalZone, formatClock, formatDuration, ownerZone} from '../../lib/format';

type Time = string | number | Date;
type TimeOptions = {zone?: string; clock24h?: boolean; now?: Time};
type ClockOptions = TimeOptions & {in?: 'list' | 'sentence' | 'alone' | 'scale'};
const datesOnly = /^\d{4}-\d\d-\d\d$/;
const digits = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

export function initial(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function number(n: number, options: {in?: 'sentence' | 'counter'; through?: 12 | 20} = {}) {
  return options.in === 'sentence' && n <= (options.through ?? 12) ? digits[n] ?? String(n) : String(n);
}

export function length(minutes: number, options: {in?: 'sentence' | 'list'} = {}) {
  const total = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : 0;
  const hours = Math.floor(total / 60), rest = total % 60;
  const whole = hours === 1 ? 'an hour' : number(hours, {in: 'sentence'}) + ' hours';
  if (hours && !rest) return whole;
  if (options.in !== 'sentence') return hours ? formatDuration(total).replace(/ min$/, '') : formatDuration(total);
  if (rest === 30) return hours ? whole + ' and a half' : 'half an hour';
  return (hours ? whole + ' and ' : '') + rest + (rest === 1 ? ' minute' : ' minutes');
}

// Keep a date-only value on the owner's civil day, even west of UTC.
export function dateOf(t: Time, zone = ownerZone()) {
  if (typeof t === 'string' && datesOnly.test(t)) return t;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: canonicalZone(zone), year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(t));
}

function dateText(key: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-GB', {...options, timeZone: 'UTC'}).format(new Date(key + 'T12:00Z'));
}

export function day(d: Time, now: Time, zone = ownerZone()) {
  const key = dateOf(d, zone), today = dateOf(now, zone);
  const distance = (Date.parse(key) - Date.parse(today)) / 86400000;
  if (distance === 0) return 'today';
  if (distance === 1) return 'tomorrow';
  if (distance === -1) return 'yesterday';
  if (Math.abs(distance) <= 6) return dateText(key, {weekday: 'long'});
  const year = key.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric';
  return dateText(key, {day: 'numeric', month: 'long', year});
}

export function clock(t: Time, options: ClockOptions = {}) {
  const {clock24h = false, zone = ownerZone(), now = Date.now()} = options;
  const time = new Date(t);
  const reading = formatClock(time, {zone, clock24h});
  if (options.in === 'scale') return reading.replace(/:\d\d/, '');
  const label = reading.replace(/ [ap]m$/, '');
  if (options.in === 'sentence' && !clock24h) return label.replace(/:00$/, '');
  if (options.in !== 'alone') return label;
  const hour = parseInt(formatClock(time, {zone, clock24h: true}), 10);
  const when = day(time, now, zone);
  if (when === 'tomorrow' || when === 'yesterday') return initial(when) + ' at ' + label;
  const period = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 20 ? 'evening' : 'at night';
  if (when === 'today') return (hour < 20 ? 'This ' + period : 'Tonight') + ' at ' + label;
  return when + ' ' + period + ', ' + label;
}

export function span(a: Time, b: Time, options: TimeOptions & {in?: 'days' | 'hours'} = {}) {
  const dates = typeof a === 'string' && datesOnly.test(a) && typeof b === 'string' && datesOnly.test(b);
  if (options.in === 'days' || (!options.in && dates)) {
    const first = dateOf(a, options.zone), last = dateOf(b, options.zone);
    const month = first.slice(0, 7) === last.slice(0, 7) ? undefined : 'long';
    return dateText(first, {day: 'numeric', month}) + ' to ' + dateText(last, {day: 'numeric', month: 'long'});
  }
  return clock(a, {...options, in: 'list'}) + ' to ' + clock(b, {...options, in: 'list'});
}

const eventName = /\b(meeting|seminar|lecture|class|lab|tutorial|call|exam|test|quiz|talk|workshop|club|rehearsal)$/i;
const studyName = /^(.+) (problems|reading|notes|review|practice|revision)$/i;
const knownSubject = /\b(analysis|algebra|topology|number theory|geometry|logic|probability|combinatorics)\b/i;

export function shortName(title: string) {
  const name = title.trim();
  const first = name.split(/ with |,/i, 1)[0].trim();
  if (first && first !== name) return first;
  const event = name.match(eventName);
  if (event) return initial(event[1].toLowerCase());
  const study = name.match(studyName);
  if (study && knownSubject.test(study[1])) return study[1];
  if ([...name].length <= 16) return name;
  const words = name.split(/\s+/);
  let prefix = words[0];
  for (const word of words.slice(1)) {
    if ([...prefix, ' ', ...word].length > 16) break;
    prefix += ' ' + word;
  }
  return prefix;
}

export function rowNames(titles: readonly string[]) {
  const names = titles.map(shortName);
  const unique = new Set<string>(), repeated = new Set<string>();
  for (const name of names) {
    if (unique.has(name)) repeated.add(name);
    unique.add(name);
  }
  return names.map((name, i) => repeated.has(name) ? titles[i] : name);
}
