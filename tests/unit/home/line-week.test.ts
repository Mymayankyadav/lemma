import {expect,it} from 'vitest';
import {weekLine} from '../../../src/ui/line/weekLine';
import {shareCardText} from '../../../src/ui/v7/shareImage';
import {evidenceMarks,nearestExam} from '../../../src/features/home/line/weekFacts';
import {examLine,heldMinutes,weekDays,weekFigures,weekLines,weekRange,weekTitle} from '../../../src/features/home/line/weekWords';
import type {HomeSummary} from '../../../src/data/types';

const dates=[17,18,19,20,21,22,23].map(day=>'2026-12-'+day);
const instant=(day:number,time='10:00')=>'2026-12-'+day+'T'+time+':00Z';

it('counts returns for closed days, rests, study of ten minutes and reviews independently',()=>{
  const plans=[
    {planDate:dates[0],ritual:{},status:'closed' as const},
    {planDate:dates[1],ritual:{restDay:true},status:'draft' as const},
  ];
  const days=weekDays(dates,plans,[{day:dates[2],minutes:9.99},{day:dates[3],minutes:10}],
    [{date:dates[3],count:4},{date:dates[4],count:1}]);
  expect(days).toEqual([true,true,false,true,true,false,false]);
  expect(weekLine(days)).toHaveLength(2);
  expect(weekLine(dates.map(()=>true))).toHaveLength(1);
  expect(weekLine(weekDays(dates,[],[],[]))).toHaveLength(0);
  expect(weekDays(dates,plans,[],[]).filter(Boolean)).toHaveLength(2);
});

it('has distinct titles, one per count, and holds both sides of the new year',()=>{
  expect(weekTitle(0)).toBe('A quiet week. It starts again when you do.');
  expect(weekTitle(1)).toBe('You came back on one day.');
  expect(weekTitle(5)).toBe('You came back on five days.');
  expect(weekTitle(6)).toBe('You came back every day but one.');
  expect(weekTitle(7)).toBe('You came back every day.');
  expect(weekRange(dates[0],dates[6])).toBe('17 to 23 December');
  expect(weekRange('2026-12-28','2027-01-03')).toBe('28 December to 3 January');
});

it('keeps zero counts distinct from unavailable reads',()=>{
  const days=[true,true,false,true,true,true,true];
  expect(weekFigures({days,minutes:0,reviews:0,proofs:null})).toMatchObject({
    label:'Six of seven days',figures:[{figure:'0 min'},{figure:'0'},{figure:'–'}],
  });
});

it('counts unaided answers from the named levels only, and retains the newest unresolved recheck',()=>{
  const row={occurred_at:instant(18),checkpoint_id:'a',concept_id:null,kind:'attempt',hint_level:0,
    novelty:'novel',outcome:'pass',level:'understand',checkpoints:{title:'Open sets'},concepts:null};
  const {proofs,marks}=evidenceMarks([row,{...row,level:'recall'},{...row,hint_level:1},
    {...row,novelty:'seen_solution'}, {...row,kind:'recheck',outcome:'fail',occurred_at:instant(19)},
    {...row,checkpoint_id:null,concept_id:'i',checkpoints:null,concepts:{name:'Compactness'},
      level:'transfer',occurred_at:instant(21)}]);
  expect(proofs).toBe(2);
  expect(weekLines(marks)).toBe('Compactness, in your own words. Open sets came loose again, so they open tomorrow.');
  expect(weekLines([...marks,{key:'checkpoint:a',name:'Open sets',at:instant(22),kind:'pass'}]))
    .toBe('Compactness, in your own words.');
  expect(weekLines([])).toBe('');
});

const now=Date.parse(instant(23,'09:00'));
const exam={at:instant(26),subject:'s',projects:['p','q']};
const block={kind:'study' as const,status:'planned' as const,subjectId:'s',
  startsAt:instant(24),endsAt:instant(24,'10:34')};
it('holds only future study time for the exam subject or its projects, without counting overlaps twice',()=>{
  const rows=[block,block,{...block,status:'done' as const},{...block,subjectId:'other'},
    {...block,subjectId:'other',projectId:'q',startsAt:instant(25),endsAt:instant(25,'10:31')},
    {...block,startsAt:instant(22),endsAt:instant(22,'11:00')},
    {...block,startsAt:instant(26,'11:00'),endsAt:instant(26,'12:00')}];
  expect(heldMinutes(exam,rows,now)).toBe(60);
  expect(examLine(exam,[block],now,'UTC')).toBe('The exam is on Saturday. Half an hour is held for it.');
  expect(examLine(exam,[],now,'UTC')).toBe('The exam is on Saturday. Nothing is held for it yet.');
  expect(examLine({...exam,at:'2027-01-02T11:00Z'},[{...block,endsAt:instant(24,'15:00')}],now,'UTC'))
    .toBe('Next week the exam is on Saturday. Five hours are held for it.');
  expect(examLine({...exam,at:'2027-01-05T11:00Z'},null,now,'UTC')).toBe('The exam is on 5 January.');
  expect(examLine({...exam,at:'2027-01-07T11:00Z'},[],now,'UTC')).toBe('');
});

it('uses the first upcoming owner exam and all its projects, without cancelling another sitting',()=>{
  const home={projects:[{id:'p',subject:{id:'s'}},{id:'q',subject:{id:'s'}},{id:'r',subject:{id:'other'}}],
    exam:{sittings:[{starts_at:instant(23),project_id:'r',status:'cancelled'},
      {starts_at:instant(29),project_id:'r',status:'active'},
      {starts_at:instant(26),project_id:'p',status:'planned'}]}} as HomeSummary;
  expect(nearestExam(home,now,'UTC')).toEqual(exam);
});

it('shares the title, the line and three numbers without names, amounts, dates or exam details',()=>{
  const counts={days:[true,true,false,true,true,true,true],minutes:205,reviews:84,proofs:1,
    title:'Private lesson',lines:'Private answer',exam:'Private exam',amount:'₹60'};
  expect(shareCardText({kind:'week',counts})).toEqual({
    eyebrow:'',headline:'You came back every day but one.',
    figures:'3 h 25 of study · 84 cards · 1 proof, unaided',footer:'',file:'lemma-week.png',
  });
  expect(()=>shareCardText({kind:'week',counts:{...counts,proofs:-3}})).toThrow();
});
