import {afterEach,expect,it} from 'vitest';
import {aimIdeas,shouldAsk,skipAim} from '../../../src/features/home/line/aims';
import {daySentence} from '../../../src/features/home/line/daySentence';
import {dayThings,type DayFacts} from '../../../src/features/home/line/dayThings';

const day='2026-12-23';
const facts:DayFacts={now:Date.parse(day+'T07:30:00Z'),zone:'UTC',firstStep:'Diagonalization',
  exam:{subject:'Algebra',date:'2026-12-26'},items:[
    {kind:'practice',key:'p',title:'Practice'},{kind:'cards',key:'r',title:'Cards'}]};
afterEach(()=>{localStorage.clear();});

it('suggests the next exam step, a proof and cards with fallbacks when they are missing',()=>{
  expect(aimIdeas(facts)).toEqual(['Finish diagonalization','One proof, slowly','Catch up on cards']);
  expect(aimIdeas({...facts,exam:undefined,items:[]})).toEqual(['The problem set','Read chapter 2','A quiet day']);
});
it('never asks over a calendar intention, a closed day, or a rest day',()=>{
  expect(shouldAsk(facts)).toBe(true);
  for(const patch of [{intention:'Finish'},{closed:true},{rest:true}])expect(shouldAsk({...facts,...patch})).toBe(false);
  const quiet={...facts,exam:undefined,intention:'One proof, slowly'};
  expect(daySentence(quiet,dayThings(quiet))).toBe('For today: one proof, slowly.');
});
it('skips just today, stops indefinitely, and undoes a change of mind',()=>{
  const tomorrow={...facts,now:facts.now+86400000};
  const reset=skipAim(day,false);
  expect(shouldAsk(facts)).toBe(false);expect(shouldAsk(tomorrow)).toBe(true);
  const undo=skipAim(day,true);expect(shouldAsk(tomorrow)).toBe(false);
  undo();expect(shouldAsk(tomorrow)).toBe(true);expect(shouldAsk(facts)).toBe(false);
  reset();expect(localStorage.getItem('lemma.android.aimAsk')).toBeNull();
});

import {vi} from 'vitest';
import {setDayPlanApiForTests} from '../../../src/data/day-plans';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import {saveAim} from '../../../src/features/home/line/aims';

vi.mock('../../../src/data/mode',()=>({getMode:()=> 'demo',getDemoProfile:()=> 'default'}));

it('accepts 200 Unicode letters, removes an aim-only draft on Undo and refuses a later edit',async()=>{
  sessionStorage.clear();
  const api=createDemoDayPlanApi();
  setDayPlanApiForTests(api);
  const input={clock:facts.now,zone:facts.zone};
  const plans=()=>api.listPlans({from:day,through:day});
  try{
    await expect(saveAim('अ'.repeat(201),input)).rejects.toThrow(/200/);
    const first=await saveAim('अ'.repeat(200),input);
    expect((await plans()).items[0].intention).toBe('अ'.repeat(200));
    await first.undo();
    expect((await plans()).items).toEqual([]);
    const {record}=await api.createPlan({planDate:day,timeZone:'UTC',intention:'Start here',ritual:{custom:true}});
    const replacement=await saveAim('Finish here',input);
    await replacement.undo();
    expect(await api.getPlan(record.id)).toMatchObject({intention:'Start here',ritual:{custom:true}});
    const old=await saveAim('First change',input);
    await saveAim('Later change',input);
    await expect(old.undo()).rejects.toThrow(/changed/);
    expect((await api.getPlan(record.id))?.intention).toBe('Later change');
  }finally{setDayPlanApiForTests(null);sessionStorage.clear();}
});
