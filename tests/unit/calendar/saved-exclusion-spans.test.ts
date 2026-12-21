import {expect,it} from 'vitest';
import type {StudyEntryRecord,StudyInterval} from '../../../src/data/study/contract';
import {savedSlices} from '../../../src/features/calendar/model';
import {sessionOf} from '../../../src/features/calendar/v7/loggedSessions';

const at=(clock:string)=>'2026-11-10T'+clock+':00.000Z';
const interval=(kind:StudyInterval['kind'],start:string,end:string):StudyInterval=>({
 id:kind+start,kind,start:at(start),end:at(end),
});
const exclusion=(from:string,to:string)=>({from:at(from),to:at(to),reason:'Away'});
const session:StudyEntryRecord={
 id:'session',intent:'Study',source:'timer',status:'saved',reflection:null,rating:null,version:1,
 createdAt:at('09:00'),savedAt:at('10:00'),updatedAt:at('10:00'),
 intervals:[interval('focus','09:00','10:00')],
 excludedIntervals:[exclusion('09:25','09:45'),exclusion('09:30','09:40')],
};

it('clips each record after subtracting its own saved exclusions',()=>{
 const other={...session,id:'other',intervals:[interval('focus','09:30','09:40')],excludedIntervals:[]};
 const slices=savedSlices([session,other],{start:at('09:15'),end:at('09:55')});
 expect(slices.map(s=>[s.entry.id,s.start,s.end])).toEqual([
  ['session',at('09:15'),at('09:25')],['session',at('09:45'),at('09:55')],['other',at('09:30'),at('09:40')],
 ]);
});

it('retains a fully excluded session’s endpoints and reports zero focus',()=>{
 const details=sessionOf({...session,excludedIntervals:[exclusion('08:00','11:00')]});
 expect(details?.start).toBe(at('09:00'));
 expect(details?.end).toBe(at('10:00'));
 expect(details?.focusMinutes).toBe(0);
 expect(details?.stretches.map(s=>[s.kind,s.minutes])).toEqual([['excluded',60]]);
});

it('assigns overlapping break and excluded time once in the session detail',()=>{
 const details=sessionOf({...session,intervals:[...session.intervals,interval('break','09:40','09:50')]});
 expect(details?.stretches.map(s=>[s.kind,s.minutes])).toEqual([
  ['focus',25],['excluded',15],['break',10],['focus',10],
 ]);
 expect(details?.focusMinutes).toBe(35);
});
