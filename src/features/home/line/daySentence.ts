import {clock, dateOf, initial, number, shortName} from '../../../ui/line/words';
import {freeMinutes} from '../v7/nextStepModel';
import {localMinute} from '../v7/todayModel';
import {daysApart, type DayFacts, type DayThings, type DayItem} from './dayThings';

const words = (value: number) => number(value, {in: 'sentence'});
const low = (title: string) => title[0]?.toLowerCase() + title.slice(1);
const plural = (n: number) => n === 1 ? '' : 's';

function closePrompt(n: number, what: string) {
  if (!n) return 'Everything is done. Close the day.';
  return initial(words(n)) + ' ' + what + plural(n) + (n === 1 ? ' is' : ' are') +
    ' still open. Send ' + (n === 1 ? 'it' : 'them') + ' on and close the day.';
}

function room(minutes: number) {
  const n = Math.floor(minutes / 60);
  return (n ? words(n) + ' more hour' + plural(n) : minutes + ' more minutes');
}

export function daySentence(facts: DayFacts, projection: DayThings, now = facts.now) {
  const {zone, clock24h, timer, exam, justDone, waiting} = facts;
  const here = new Date(now);
  const minute = localMinute(here, zone);
  const time = (at: string) => clock(at, {zone, clock24h, in: 'sentence'});
  const when = (item: DayItem) => shortName(item.title) + (item.at ? ' at ' + time(item.at) : '');
  const open = projection.things.filter(item => item.state !== 'done');
  const [first] = open;
  const timed = open.filter(item => item.at && Date.parse(item.at) > now)
    .sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!));
  const [next, after] = timed;
  const distance = exam ? daysApart(dateOf(now, zone), exam.date) : Infinity;
  const within = distance >= 0 && distance <= 14;
  const examWhen = distance < 1 ? 'today' + (exam?.at ? ' at ' + time(exam.at) : '') :
    distance === 1 ? 'tomorrow' : 'in ' + words(distance) + ' days';
  const start = first ? 'Start with ' + low(first.title.split(',')[0]) + '.' : '';
  const examText = exam?.subject + ' exam ' + examWhen + '.' +
    (distance && start && first?.kind !== 'exam' ? ' ' + start : '');

  if (facts.closed) return here.toLocaleDateString('en-GB', {weekday: 'long', timeZone: zone}) + ' is closed. Sleep well.';
  if (timer) return 'The rest can wait' + (timer.end ? ' until ' + time(timer.end) : '') + '.';
  if (waiting) return 'Still waiting for your ' + waiting + '. Your ' +
    (waiting === 'calendar' ? 'tasks are' : 'calendar is') + ' here.';
  if (minute >= 1200 || minute < 240) {
    const thoughts = facts.openThoughts?.length ?? open.filter(item => item.kind === 'thought').length;
    return thoughts ? closePrompt(thoughts, 'thought') : closePrompt(open.length, 'thing');
  }
  if (minute < 720 && facts.yesterdayOpen) {
    const event = next && shortName(next.title) + ' is at ' + time(next.at!);
    if (within) return 'A new day. The exam is ' + examWhen + (event ? ', ' + low(event) : '') + '.';
    return 'A new day.' + (event ? ' ' + event + '.' : '');
  }
  if (facts.tooMuch) {
    if (facts.behind && open.length<=15) return initial(words(facts.behind))+
      (facts.behind===1?' step is':' steps are')+' behind. These three catch up, the rest can move.';
    const total=projection.total>15?projection.total:open.length;
    return total + ' is too many. These three matter, the rest can move.';
  }
  if (justDone && now >= justDone.at && now - justDone.at < 600000) {
    const prefix = justDone.title + ' is done. ';
    if (!first) return prefix + 'That was the last one.';
    return prefix + (first.kind === 'cards' ? 'The cards are' : shortName(first.title) + ' is') + ' next' +
      (next && next !== first ? ', then the ' + low(when(next)) : '') + '.';
  }
  if (minute < 720 && within) return examText;
  if (next) {
    const gap = Math.floor((Date.parse(next.at!) - now) / 60000);
    const available = Math.min(gap, facts.free ?? freeMinutes(now, next.at, gap));
    if (available >= 30) return when(next) + '. There’s room for ' + room(available) + ' before it.';
    if (after) return when(next) + ', then ' + low(when(after)) + '.';
    return when(next) + '. Then the ' + (minute >= 1020 ? 'evening' : 'day') + ' is free.';
  }
  if (within) return examText;
  if (facts.intention) return 'For today: '+low(facts.intention)+(/[.?!]$/.test(facts.intention)?'':'.');
  if (start) return start;
  return projection.done ? 'Everything is done. The rest of the day is yours.' : '';
}
