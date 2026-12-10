import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi} from '../../../src/data/tasks/contract';

const fx=vi.hoisted(()=>({listPlans:vi.fn(),tasks:null as TaskApi|null}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'},isPending:false}),useHome:()=>({data:{due:0}})}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>({listPlans:fx.listPlans})}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>({listThoughts:async()=>({items:[]})})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listStudyEntries:async()=>[],listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>fx.tasks}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:async()=>({reviews:[]})})}));
vi.mock('../../../src/features/calendar/v7/suggestions',()=>({loadSuggestions:async()=>({result:{placements:[]}})}));
vi.mock('../../../src/features/practice/Page',()=>({loadAllPracticeTopics:async()=>[]}));
vi.mock('../../../src/data/practice-topics',()=>({getPracticeTopicApi:()=>({listPracticedTopicIds:async()=>[]})}));

const today='2026-11-19',tomorrow='2026-11-20',moveAll='Move all to tomorrow';
let host:HTMLDivElement,root:Root,tasks:TaskApi;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 sessionStorage.clear();localStorage.clear();
 tasks=createDemoTaskApi();fx.tasks=tasks;
 fx.listPlans.mockReset().mockResolvedValue({items:[]});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{
 act(()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();
});
function button(label:string){
 const result=[...host.querySelectorAll('button')].find(element=>element.textContent?.trim()===label);
 expect(result,label).toBeDefined();
 return result!;
}
async function click(label:string){await act(async()=>button(label).click());}
async function setup(failureIndex:number){
 const ids:string[]=[];
 for(let position=0;position<3;position++){
  const {record}=await tasks.createTask({title:'Loose end '+position,position,due:{kind:'date',date:today}});
  ids.push(record.id);
 }
 const update=tasks.updateTask.bind(tasks);
 let failOnce=true;
 const writes=vi.spyOn(tasks,'updateTask').mockImplementation(async(id,version,patch)=>{
  if(failOnce&&id===ids[failureIndex]){failOnce=false;throw new Error('Move interrupted');}
  return update(id,version,patch);
 });
 await act(async()=>root.render(<MemoryRouter initialEntries={['/today/close?date='+today]}><CloseDayV7/></MemoryRouter>));
 await vi.waitFor(()=>expect(button(moveAll).disabled).toBe(false));
 return {ids,writes};
}
async function dueDates(ids:string[]){
 return Promise.all(ids.map(async id=>(await tasks.getTask(id))?.due));
}

it.each([0,2])('retries the uncommitted tasks after a failure at position %i',async position=>{
 const {ids,writes}=await setup(position);
 await click(moveAll);
 expect(await dueDates(ids)).toEqual(ids.map((_,i)=>({kind:'date',date:i<position?tomorrow:today})));
 expect(host.textContent).toContain('Move interrupted');
 expect(button(moveAll).disabled).toBe(false);
 await click(moveAll);
 expect(writes.mock.calls.map(([id])=>id)).toEqual([...ids.slice(0,position+1),...ids.slice(position)]);
 expect(await dueDates(ids)).toEqual(ids.map(()=>({kind:'date',date:tomorrow})));
});

it('blocks writes until a failed refresh has been retried successfully',async()=>{
 const {ids,writes}=await setup(1);
 let rejectRead!:(reason:Error)=>void;
 fx.listPlans.mockImplementationOnce(()=>new Promise((_,reject)=>{rejectRead=reject;}));
 await click(moveAll);
 expect(writes).toHaveBeenCalledTimes(2);
 expect(host.textContent).toContain('Move interrupted');
 expect(button(moveAll).disabled).toBe(true);
 await act(async()=>rejectRead(new Error('Refresh unavailable')));
 expect(host.textContent).toContain('Refresh unavailable');
 expect(button(moveAll).disabled).toBe(true);
 await click(moveAll);
 await click('Retry');
 expect(writes).toHaveBeenCalledTimes(2);
 expect(host.textContent).toContain('Move interrupted');
 expect(host.textContent).not.toContain('Refresh unavailable');
 expect(button(moveAll).disabled).toBe(false);
 await click(moveAll);
 expect(writes.mock.calls.map(([id])=>id)).toEqual([ids[0],ids[1],ids[1],ids[2]]);
 expect(await dueDates(ids)).toEqual(ids.map(()=>({kind:'date',date:tomorrow})));
});
