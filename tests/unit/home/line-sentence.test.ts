import {restSentence} from '../../../src/features/home/line/restDay';
import {expect, it} from 'vitest';
import {dayThings, type DayFacts} from '../../../src/features/home/line/dayThings';
import {daySentence} from '../../../src/features/home/line/daySentence';
import {at, dayItems, dayStates, morning, today, zone} from '../../fixtures/line/day';

const start = Date.parse(morning);
const defaults = {zone, now:start, items:dayItems, exam:dayStates.morning.exam};
const sentence = (overrides: Partial<DayFacts>) => {
  const facts = {...defaults, ...overrides};
  return daySentence(facts, dayThings(facts));
};
const timer = {key:'step2', seconds:1002, end:at('10:06')};
const first = {...dayItems[0], at:at('09:00'), title:'Analysis'};
const night = Date.parse(at('20:00'));
const finished = {title:'Step 2', at:start};
const later = {now:Date.parse(at('17:15')), items:[dayItems[5]]};
const examples: [Partial<DayFacts>, string][] = [
  [{closed:true,timer}, 'Wednesday is closed. Sleep well.'],
  [{timer,waiting:'tasks'}, 'The rest can wait until 10:06.'],
  [{timer:{...timer, end:undefined}}, 'The rest can wait.'],
  [{waiting:'tasks'}, 'Still waiting for your tasks. Your calendar is here.'],
  [{waiting:'calendar'}, 'Still waiting for your calendar. Your tasks are here.'],
  [{now:night,openThoughts:[first]}, 'One thought is still open. Send it on and close the day.'],
  [{now:night,openThoughts:[first, first]}, 'Two thoughts are still open. Send them on and close the day.'],
  [{now:night,items:[first]}, 'One thing is still open. Send it on and close the day.'],
  [{now:night,items:[first,dayItems[5]]}, 'Two things are still open. Send them on and close the day.'],
  [{now:night,items:[]}, 'Everything is done. Close the day.'],
  [{yesterdayOpen:true,now:Date.parse(at('08:00')),items:[first]}, 'A new day. The exam is in three days, analysis is at 9.'],
  [{yesterdayOpen:true,now:Date.parse(at('08:00')),items:[first],exam:undefined}, 'A new day. Analysis is at 9.'],
  [{yesterdayOpen:true,items:[],exam:undefined}, 'A new day.'],
  [{tooMuch:true,justDone:finished}, '9 is too many. These three matter, the rest can move.'],
  [{justDone:finished, items:[dayItems[3],dayItems[1]]}, 'Step 2 is done. The cards are next, then the meeting at 3.'],
  [{justDone:finished, items:[]}, 'Step 2 is done. That was the last one.'],
  [{}, 'Linear Algebra exam in three days. Start with diagonalization.'],
  [{exam:{subject:'Algebra',date:today,at:at('10:00')}}, 'Algebra exam today at 10.'],
  [{exam:{subject:'Algebra',date:'2026-12-24'}}, 'Algebra exam tomorrow. Start with diagonalization.'],
  [later, 'Seminar at 8. There’s room for one more hour before it.'],
  [{...later, free:40}, 'Seminar at 8. There’s room for 40 more minutes before it.'],
  [{...later, free:126}, 'Seminar at 8. There’s room for two more hours before it.'],
  [{...later, free:20}, 'Seminar at 8. Then the evening is free.'],
  [{...later, free:20,items:[dayItems[5],{...dayItems[1],title:'Dinner',at:at('21:00'),until:at('22:00')}]}, 'Seminar at 8, then dinner at 9.'],
  [{...later,now:Date.parse(at('16:30')),free:0}, 'Seminar at 8. Then the day is free.'],
  [{...later,items:[first]}, 'Linear Algebra exam in three days. Start with analysis.'],
  [{items:[first],exam:undefined}, 'Start with analysis.'],
  [{items:[dayItems[9]],exam:undefined}, 'Everything is done. The rest of the day is yours.'],
  [{items:[],exam:undefined}, ''],
];
it.each(examples)('chooses the first matching sentence (%#)', (facts, expected) => expect(sentence(facts)).toBe(expected));

it('names only the cards for a nearby exam, using their review estimate',()=>{
  const cards={...defaults,items:[dayItems[3]],examCards:11,examMinutes:6};
  expect(restSentence({...cards,exam:undefined})).toBe('Reviews can wait until tomorrow. It costs you almost nothing.');
  expect(restSentence({...cards,exam:{date:'2026-12-25',subject:'Analysis'}})).toBe('Eleven cards are for the exam. Six minutes are enough.');
  expect(restSentence({...cards,items:[]})).toBe('Nothing is waiting either.');
  expect(sentence({behind:2,tooMuch:true})).toBe('Two steps are behind. These three catch up, the rest can move.');
});
