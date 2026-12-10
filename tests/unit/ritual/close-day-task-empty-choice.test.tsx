import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi} from '../../../src/data/tasks/contract';
import type {StudyEntryRecord} from '../../../src/data/study/contract';

const fx=vi.hoisted(()=>({plans:vi.fn(),tasks:null as TaskApi|null,close:vi.fn(),entries:[] as StudyEntryRecord[]}));
const day='2026-11-19',tomorrow='2026-11-20';
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'},isPending:false}),useHome:()=>({data:{due:0}})}));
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
 fx.plans.mockReset().mockResolvedValue({items:[{id:'plan',version:3,status:'committed',timeZone:'UTC',planDate:day,ritual:{}}]});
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
it.each([0,1])('keeps the empty first-task choice separate from a real Not chosen yet task (choice %s)',async index=>{
 const task=await add('Not chosen yet',7);await render();
 const picker=host.querySelector<HTMLButtonElement>('button[aria-label^="First task tomorrow:"]');
 expect(picker).toBeTruthy();await act(async()=>picker!.click());
 const choices=[...document.querySelectorAll<HTMLElement>('label.v7-radio-row,[role="option"]')]
  .filter(el=>el.textContent?.trim()==='Not chosen yet');
 expect(choices).toHaveLength(2);
 await act(async()=>(choices[index].querySelector('input')??choices[index]).click());
 const close=[...host.querySelectorAll('button')].find(el=>el.textContent?.includes('Close the day'));
 expect(close).toBeTruthy();await act(async()=>close!.click());
 expect(fx.close).toHaveBeenCalledWith('plan',3,expect.objectContaining({tomorrowFirstTaskId:index===0?null:task.id}),
  {tomorrowFirstTaskId:index===0?null:task.id});
});
