import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {setStudyApiForTests} from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import type {GoalRecord} from '../../../src/data/study-goals/contract';
import TodayFocus from '../../../src/features/focus/TodayFocus';
import ProgressGoals from '../../../src/features/progress-v6/goals';

vi.mock('../../../src/data/mode',async load=>({...await load<typeof import('../../../src/data/mode')>(),getMode:()=> 'demo',getDemoProfile:()=> 'first-use'}));
vi.mock('../../../src/data',()=>({getApi:()=>({
 getSettings:async()=>({}),listSubjects:async()=>[],listProjects:async()=>[],
})}));
const goal:GoalRecord={id:'local-goal',period:'custom',startDate:'2026-11-25',endDate:'2026-11-25',timeZone:'UTC',
 targetMinutes:90,subjectId:null,projectId:null,archivedAt:null,version:1,
 createdAt:'2026-11-25T08:00:00Z',updatedAt:'2026-11-25T08:00:00Z'};

beforeEach(()=>{vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date']});});
afterEach(()=>{vi.useRealTimers();setStudyApiForTests(null);vi.unstubAllGlobals();});
it('renders the timer’s net saved focus in both the Today Focus log and corresponding goal',async()=>{
 const study=createDemoStudyApi(true);
 vi.setSystemTime(new Date('2026-11-25T08:00:00Z'));
 let entry=(await study.startStudyEntry({intent:'Local sample',source:'timer'})).record;
 vi.setSystemTime(new Date('2026-11-25T08:45:00Z'));
 entry=(await study.excludeMinutes(entry.id,entry.version,15,'Interruption')).record;
 vi.setSystemTime(new Date('2026-11-25T09:00:00Z'));
 await study.saveStudyEntry(entry.id,entry.version);
 const saved=await study.listStudyEntries({start:'2026-11-25T00:00:00Z',end:'2026-11-26T00:00:00Z'});
 setStudyApiForTests(study);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter><TodayFocus/><ProgressGoals zone="UTC"
   page={{items:[goal],total:1,nextCursor:null}} entries={saved} error="" loading={false}
   onSaved={()=>{}} onPrevious={()=>{}} onNext={()=>{}} canPrevious={false}/></MemoryRouter>));
  await vi.waitFor(async()=>{await act(async()=>{});expect(host.querySelector('output[aria-label="Logged today"]')?.textContent).not.toBe('0 min');});
  const texts=[host.querySelector('output[aria-label="Logged today"]')?.textContent,
   host.querySelector('[data-goal-id]')?.textContent];
  console.log('Saved focus and goal views',texts);
  expect(texts[0]).toContain('45 min');
  expect(texts[1]).toContain('45 of 90 min saved');
 }finally{await act(async()=>root.unmount());host.remove();}
});
