import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import Page from '../../../src/features/ritual/Page';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi} from '../../../src/data/tasks/contract';

const fx=vi.hoisted(()=>({tasks:null as TaskApi|null,close:vi.fn(),dismiss:vi.fn(),thoughts:[] as {id:string;text:string;status:string;version:number}[]}));
const day='2026-11-19';
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'},isPending:false}),useHome:()=>({data:{due:0}})}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>({
 listPlans:async()=>({items:[{id:'plan',version:3,status:'committed',timeZone:'UTC',planDate:day,ritual:{}}],total:1,nextCursor:null}),
 closePlan:fx.close,
})}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>({
 listThoughts:async()=>({items:fx.thoughts,total:fx.thoughts.length,nextCursor:null}),dismissThought:fx.dismiss,
})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listStudyEntries:async()=>[],listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>fx.tasks}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:async()=>({reviews:[]})})}));
vi.mock('../../../src/features/calendar/v7/suggestions',()=>({loadSuggestions:async()=>({result:{placements:[]}})}));
vi.mock('../../../src/features/practice/Page',()=>({loadAllPracticeTopics:async()=>[]}));
vi.mock('../../../src/data/practice-topics',()=>({getPracticeTopicApi:()=>({listPracticedTopicIds:async()=>[]})}));

let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();localStorage.clear();
 sessionStorage.setItem('lemma.v6.demo.tasks.v1',JSON.stringify({schema:1,tasks:[]}));
 fx.tasks=createDemoTaskApi();
 fx.thoughts=[{id:'thought',text:'Refresh this day',status:'open',version:1}];
 fx.close.mockReset().mockResolvedValue({record:{id:'plan',version:4,status:'closed'}});
 fx.dismiss.mockReset().mockImplementation(async()=>{fx.thoughts=[];return {record:{id:'thought',version:2,status:'dismissed'}};});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.unstubAllGlobals();});

it.each([
 ['V6',false],['V6',true],['V7',false],['V7',true],
] as const)('%s can close after a selected task completes elsewhere, preserving eligible choices=%s',async(screen,keepEligible)=>{
 const completed=(await fx.tasks!.createTask({title:'Will complete',position:1,due:{kind:'date',date:day}})).record;
 const eligible=keepEligible?(await fx.tasks!.createTask({title:'Still open',position:2,due:{kind:'date',date:day}})).record:null;
 const first=eligible??completed;
 await act(async()=>root.render(<MemoryRouter initialEntries={['/today/close?date='+day]}>
  {screen==='V6'?<Page/>:<CloseDayV7/>}
 </MemoryRouter>));
 if(screen==='V6'){
  const checkboxes=[...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(checkboxes).toHaveLength(keepEligible?2:1);
  for(const checkbox of checkboxes)await act(async()=>checkbox.click());
  await act(async()=>{const select=host.querySelector('select')!;select.value=first.id;
   select.dispatchEvent(new Event('change',{bubbles:true}));});
 }else{
  const picker=host.querySelector<HTMLButtonElement>('button[aria-label^="First task tomorrow:"]');
  expect(picker).toBeTruthy();await act(async()=>picker!.click());
  const choice=[...document.querySelectorAll<HTMLElement>('label.v7-radio-row,[role="option"]')]
   .find(row=>row.textContent?.trim()===first.title);
  expect(choice).toBeTruthy();await act(async()=>(choice!.querySelector('input')??choice!).click());
  await act(async()=>{const aim=host.querySelector<HTMLInputElement>('input[placeholder="What will you understand?"]')!;
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(aim,'Keep this aim');
   aim.dispatchEvent(new Event('input',{bubbles:true}));});
 }
 await fx.tasks!.updateTask(completed.id,completed.version,{status:'completed'});
 const dismiss=[...host.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Dismiss');
 expect(dismiss).toBeTruthy();await act(async()=>dismiss!.click());
 const close=[...host.querySelectorAll('button')].find(button=>button.textContent?.trim().startsWith('Close '));
 expect(close).toBeTruthy();expect(close!.disabled).toBe(false);
 await act(async()=>close!.click());
 expect(fx.close).toHaveBeenCalledTimes(1);
 expect(fx.close.mock.calls[0][2]).toMatchObject({
  carryOverTaskIds:screen==='V6'&&eligible?[eligible.id]:[],tomorrowFirstTaskId:eligible?.id??null,
  ...(screen==='V7'?{tomorrowAim:'Keep this aim'}:{}),
 });
});
