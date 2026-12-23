export {readTodayLimit} from '../../../actions/dayLimit';
import {dateOf, initial, number} from '../../../ui/line/words';
import {daysApart, type DayFacts} from './dayThings';

const count=(n:number)=>number(n,{in:'sentence',through:20});
export function restSentence(facts:DayFacts) {
  const review = facts.items.find(i=>i.kind==='cards' && !i.saved && !i.doneAt);
  if(!review) return 'Nothing is waiting either.';
  const distance = facts.exam ? daysApart(dateOf(facts.now,facts.zone),facts.exam.date) : Infinity;
  const due = facts.examCards ?? 0;
  if (!due || distance < 0 || distance > 3) return 'Reviews can wait until tomorrow. It costs you almost nothing.';
  const minutes = review.minutes ?? 1;
  return initial(count(due)) + (due === 1 ? ' card is' : ' cards are') + ' for the exam. ' +
    initial(count(minutes)) + (minutes === 1 ? ' minute is' : ' minutes are') + ' enough.';
}

export function oldWords(n:number) {
  if(n <= 0) return;
  const total = initial(count(n));
  return {title:total + (n===1 ? ' thing is' : ' things are') + ' older than a week. ' +
    (n===1 ? 'It' : 'They') + ' can wait without a date.',
    button:n===1?'Let it wait':'Let them wait', receipt:total + (n===1?' waits':' wait') + ' without a date'};
}
