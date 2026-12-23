import {clock, dateOf, day, length} from '../../../ui/line/words';
import {daysApart, itemTitle, type DayFacts, type DayThings, type Thing} from './dayThings';

export const weekday = (date: string, short = false) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-GB', {timeZone: 'UTC', weekday: short ? 'short' : 'long'});

export function bigDetail(item: Thing, facts: DayFacts) {
  const span = item.minutes ? length(item.minutes) : '';
  const about = span && 'about ' + span;
  const parts = (...items: (string | undefined)[]) => items.filter(Boolean).join(', ');
  if (item.step) return parts('Step ' + item.step + (item.steps ? ' of ' + item.steps : ''), about);
  if (item.kind === 'checkpoint') return 'due today';
  if (item.kind === 'cards') return parts(item.topic && 'Mostly ' + item.topic, about);
  if (item.at) return parts(clock(item.at, facts), item.place ?? span);
  return item.second || about;
}

export function parcelTile(item: Thing, facts: DayFacts) {
  const time = (at: string) => clock(at, {...facts, in: 'sentence'});
  if (item.arrived && item.until && Date.parse(item.until) <= facts.now && dateOf(item.until, facts.zone) === dateOf(facts.now, facts.zone)) return;
  const place = item.place && 'At the ' + item.place;
  const second = item.arrived ? [place, item.until && 'until ' + time(item.until)].filter(Boolean).join(' ') :
    item.at && item.until ? 'between ' + time(item.at) + ' and ' + time(item.until) : item.second;
  return {thing: item, title: item.title + (item.arrived ? ' arrived' : ' come today'), second};
}

export function supplyTile(item: Thing) {
  const left = item.left ?? 0;
  return {thing: item, title: item.title + ', ' + (!left ? 'none' : left + (left === 1 ? ' day' : ' days')) + ' left',
    second: item.list ? 'On ' + item.list + '’s list' : 'Not on a list yet'};
}

export function sessionText(cards: NonNullable<DayFacts['cards']>, facts: DayFacts) {
  const date = day(cards.day, facts.now, facts.zone);
  const when = date === 'today' || date === 'yesterday' ? date : 'on ' + date;
  return cards.name + ' wrote ' + cards.count + (cards.count === 1 ? ' card ' : ' cards ') + when + '.';
}

export function weekBars(week: NonNullable<DayFacts['week']>) {
  const top = Math.max(1, ...week.map(item => item.minutes));
  return week.map(item => ({...item, height: 128 * item.minutes / top, secondaryHeight: 128 * (item.secondary ?? 0) / top, short: weekday(item.day, true),
    spoken: weekday(item.day) + ' ' + (item.minutes || 'none')}));
}

export function dayRows(facts: DayFacts, {things}: DayThings, tablet = false) {
  const open = things.filter(item => item.state !== 'done');
  const big = open.find(item => ['block', 'task', 'cards', 'practice', 'checkpoint', 'exam'].includes(item.kind));
  const available = open.filter(item => item !== big);
  const limit = tablet ? 3 : 2;
  const timed = available.filter(item => item.at && Date.parse(item.at) > facts.now && ['block','exam','task'].includes(item.kind));
  const preferred = [...timed].sort((a, b) => Number(!!a.study) - Number(!!b.study)).slice(0, limit);
  const rows = timed.filter(item => preferred.includes(item)).map(item => ({
    key: item.key, start: clock(item.at!, facts), title: itemTitle(item),
    end: facts.conflict?.key === item.key ? 'to check' : item.place || (item.minutes ? length(item.minutes) : ''), href: item.open,
  }));
  const due = facts.due;
  if (due && rows.length < 2 && daysApart(dateOf(facts.now, facts.zone), due.date) <= 7) {
    rows.push({key: 'upcoming', start: weekday(due.date, true), title: due.title + ' is due',
      end: due.total ? (due.left ?? due.total) + ' of ' + due.total + ' left' : '', href: due.href ?? '/tasks'});
  }
  const band = facts.offline ? 'offline' : facts.failed ? 'failed' : facts.conflict ? 'conflict' : facts.question ? 'question' :
    facts.reading && !facts.pageAside ? 'reading' : undefined;
  const cards = !facts.timer && !facts.failed && !facts.waiting && big?.kind !== 'cards' ? facts.cards : undefined;
  const parcel = available.find(item => item.kind === 'parcel');
  const supply = available.find(item => item.kind === 'supply');
  const tiles = !!(facts.missed?.length || cards || band || facts.waiting || facts.justDone || facts.timer);
  return {big, band, cards, rows,
    parcel: !tiles && parcel ? parcelTile(parcel, facts) : undefined,
    supply: !tiles && supply ? supplyTile(supply) : undefined,
    remaining: available.filter(item => !item.at).slice(0, 2)};
}
