import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi} from '../../../src/data/tasks/contract';
import type {StudyEntryRecord} from '../../../src/data/study/contract';

const fx=vi.hoisted(()=>({plans:vi.fn(),tasks:null as TaskApi|null,close:vi.fn(),entries:[] as StudyEntryRecord[]}));
const day='2026-03-07',tomorrow='2026-03-08';
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'America/New_York'},isPending:false}),useHome:()=>({data:{due:0}})}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>({
 listPlans:fx.plans,
 closePlan:fx.close,
})}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>({listThoughts:async()=>({items:[]})})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listStudyEntries:async()=>fx.entries,listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>fx.tasks}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:async()=>({reviews:[]})})}));
vi.mock('../../../src/features/calendar/v7/suggestions',()=>({loadSuggestions:async()=>({result:{placements:[]}})}));
vi.mock('../../../src/data/practice-topics',()=>({getPracticeTopicApi:()=>({listPracticedTopicIds:async()=>[]})}));
vi.mock('../../../src/features/practice/Page',()=>({loadAllPracticeTopics:async()=>[]}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 sessionStorage.clear();localStorage.clear();fx.tasks=createDemoTaskApi();fx.entries=[];
 fx.plans.mockReset().mockResolvedValue({items:[{id:'plan',version:3,status:'committed',timeZone:'America/New_York',planDate:day,ritual:{}}]});
 fx.close.mockReset().mockResolvedValue({record:{id:'plan',version:4,status:'closed'}});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.restoreAllMocks();});
async function render(){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/today/close?date='+day]}><CloseDayV7/></MemoryRouter>));
 await vi.waitFor(async()=>{await act(async()=>{});expect(host.querySelector('input[placeholder="What will you understand?"]')).toBeTruthy();},{timeout:5000});
}
function button(text:string){
 const result=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===text||b.getAttribute('aria-label')===text);
 expect(result,text).toBeTruthy();return result!;
}
async function click(text:string){await act(async()=>button(text).click());}
async function add(title:string,position:number){
 return (await fx.tasks!.createTask({title,due:{kind:'date',date:day},position})).record;
}

it.each(['single','all'])('moving a timed task %s to tomorrow preserves its owner-local time through DST',async mode=>{
 const at='2026-03-07T21:30:00.000Z';
 const task=(await fx.tasks!.createTask({title:'Submit seminar notes',due:{kind:'instant',at},position:9})).record;
 const untimed=await add('Date-only task',11);
 await render();
 await click(mode==='single'?'Move Submit seminar notes to tomorrow':'Move all to tomorrow');
 if(mode==='single')await click('Move Date-only task to tomorrow');
 const got=(await fx.tasks!.getTask(task.id))?.due;
 console.log(mode,'timed task due after rescheduling',got);
 expect((await fx.tasks!.getTask(untimed.id))?.due).toEqual({kind:'date',date:tomorrow});
 expect(got).toEqual({kind:'instant',at:'2026-03-08T20:30:00.000Z'});
});
