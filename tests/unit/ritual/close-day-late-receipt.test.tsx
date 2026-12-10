import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {Link,MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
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
 expect(host.querySelector('input[placeholder="What will you understand?"]')).toBeTruthy();
}
function button(text:string){
 const result=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===text||b.getAttribute('aria-label')===text);
 expect(result,text).toBeTruthy();return result!;
}
async function click(text:string){await act(async()=>button(text).click());}
async function add(title:string,position:number){
 return (await fx.tasks!.createTask({title,due:{kind:'date',date:day},position})).record;
}

it('a late close for A leaves the selected date B open and actionable',async()=>{
 const plans=createDemoDayPlanApi(async snapshot=>snapshot);
 async function committed(planDate:string){
  const draft=(await plans.createPlan({planDate,timeZone:'UTC'})).record;
  const preview=(await plans.previewPlan(draft.id,draft.version,[],{sources:[]})).record;
  return (await plans.commitPlan(preview.id,preview.version)).record;
 }
 const a=await committed(day),b=await committed(tomorrow);
 fx.plans.mockImplementation(plans.listPlans);
 let release!:()=>void;
 fx.close.mockImplementation(async(...args:Parameters<typeof plans.closePlan>)=>{
  const receipt=await plans.closePlan(...args);
  if(args[0]===a.id)await new Promise<void>(resolve=>{release=resolve;});
  return receipt;
 });
 await act(async()=>root.render(<MemoryRouter initialEntries={['/today/close?date='+day]}>
 <Link to={'/today/close?date='+tomorrow}>Day B</Link><CloseDayV7/></MemoryRouter>));
 const close=()=>[...host.querySelectorAll('button')].find(el=>el.textContent?.includes('Close the day'));
 await vi.waitFor(async()=>{await act(async()=>{});expect(close()).toBeTruthy();},{timeout:5000});
 await act(async()=>close()!.click());
 expect((await plans.getPlan(a.id))?.status).toBe('closed');
 await act(async()=>host.querySelector('a')!.click());
 await vi.waitFor(async()=>{await act(async()=>{});expect(host.textContent).toMatch(/20 Nov|Nov 20/);expect(close()).toBeTruthy();},{timeout:5000});
 await act(async()=>release());
 console.log('selected day B after A closes',host.querySelector('main')?.getAttribute('aria-label'),'B saved status',(await plans.getPlan(b.id))?.status);
 expect((await plans.getPlan(b.id))?.status).toBe('committed');
 expect(host.querySelector('main')?.getAttribute('aria-label')).toBe('Close the day');
 expect(close()).toBeTruthy();
 await vi.waitFor(async()=>{await act(async()=>{});expect(close()).toBeTruthy();},{timeout:5000});
 await act(async()=>close()!.click());
 expect((await plans.getPlan(b.id))?.status).toBe('closed');
});
