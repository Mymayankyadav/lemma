import {act,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import SuggestionsBanner from '../../../src/features/calendar/v7/SuggestionsBanner';
import type {SuggestedBlock} from '../../../src/features/calendar/v7/DayGrid';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import type {StudyApi} from '../../../src/data/study/contract';
import type {TaskApi} from '../../../src/data/tasks/contract';
import type {DayPlanApi} from '../../../src/data/day-plans/contract';

const fx=vi.hoisted(()=>({notify:vi.fn(),load:vi.fn(),study:null as StudyApi|null,tasks:null as TaskApi|null,plans:null as DayPlanApi|null}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>fx.notify}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>fx.study}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>fx.tasks}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>fx.plans}));
vi.mock('../../../src/features/calendar/v7/suggestions',()=>({loadSuggestions:fx.load}));
vi.mock('../../../src/features/planner/Sheet',()=>({default:()=>null}));
const friday='2026-12-11',saturday='2026-12-12';
let host:HTMLElement,root:ReturnType<typeof createRoot>;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();localStorage.clear();
 vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-10T09:00:00Z')});
 fx.study=createDemoStudyApi(true);fx.tasks=createDemoTaskApi();fx.plans=createDemoDayPlanApi(async snapshot=>snapshot,fx.study);
 const first=(await fx.tasks.createTask({title:'Friday lemma',estimateMinutes:30})).record;
 const second=(await fx.tasks.createTask({title:'Saturday proof',estimateMinutes:30})).record;
 fx.load.mockImplementation(async(date:string)=>{
  const tasks=date===friday?[first]:[second];
  const blocks=await fx.study!.listCalendarBlocks({start:date+'T00:00:00Z',end:(date===friday?saturday:'2026-12-13')+'T00:00:00Z'});
  // A newly mounted preview must reflect the block that the real acceptance path persisted.
  const available=tasks.filter(task=>!blocks.some(block=>block.taskId===task.id&&block.status!=='cancelled'));
  const placements=available.map(task=>({taskId:task.id,date,start:date+'T10:00:00.000Z',end:date+'T10:30:00.000Z',minutes:30,part:1}));
  return {result:{placements,unplaced:[],days:[],placedTaskIds:available.map(task=>task.id)},tasks,entries:[],blocks};
 });
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{
 act(()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();vi.clearAllMocks();
});
function CalendarDates(){
 const [date,setDate]=useState(friday),[items,setItems]=useState<SuggestedBlock[]>([]);
 return <><button onClick={()=>setDate(friday)}>Friday</button><button onClick={()=>setDate(saturday)}>Saturday</button><output>{date}</output>
  {items.filter(item=>item.start.slice(0,10)===date).map(item=><button key={item.id} onClick={item.onAccept}>{item.title}</button>)}
  <SuggestionsBanner inline date={date} zone="UTC" openPlanner={false} onChanged={()=>{}} onPlannerClosed={()=>{}} onSuggest={setItems}/></>;
}
const button=(label:string)=>[...host.querySelectorAll('button')].find(node=>node.textContent===label);
async function click(label:string){
 expect(button(label),label).toBeDefined();
 await act(async()=>button(label)!.click());
}
const fridayBlocks=()=>fx.study!.listCalendarBlocks({start:friday+'T00:00:00Z',end:saturday+'T00:00:00Z'});
async function acceptAndReturn(){
 await act(async()=>root.render(<CalendarDates/>));
 await click('Friday lemma');
 expect(await fridayBlocks()).toHaveLength(1);
 const undo=fx.notify.mock.calls.find(call=>call[1]?.action?.label==='Undo')?.[1].action;
 expect(undo).toBeTruthy();
 await click('Saturday');expect(button('Saturday proof')).toBeTruthy();
 await click('Friday');
 expect(host.querySelector('output')?.textContent).toBe(friday);
 expect(button('Friday lemma')).toBeUndefined();
 return undo;
}
it('restores a persisted Friday suggestion when Undo is used after leaving and returning',async()=>{
 const undo=await acceptAndReturn();
 await act(async()=>undo.onClick());
 expect(await fridayBlocks()).toHaveLength(0);
 expect(button('Friday lemma')).toBeTruthy();
 expect(button('Saturday proof')).toBeUndefined();
});
it('does not publish the returning-day Undo refresh after another navigation',async()=>{
 const undo=await acceptAndReturn();
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 const load=fx.load.getMockImplementation()!;
 fx.load.mockImplementationOnce(async(...args:any[])=>{const result=await load(...args);await pending;return result;});
 try{
  await act(async()=>undo.onClick());
  expect(await fridayBlocks()).toHaveLength(0);
  await click('Saturday');expect(button('Saturday proof')).toBeTruthy();
  await act(async()=>release());
  expect(button('Saturday proof')).toBeTruthy();
  expect(button('Friday lemma')).toBeUndefined();
 }finally{release();await act(async()=>{});}
});
it('keeps the newer Undo preview when the pending return-to-Friday read finishes last',async()=>{
 await act(async()=>root.render(<CalendarDates/>));
 await click('Friday lemma');
 expect(await fridayBlocks()).toHaveLength(1);
 const undo=fx.notify.mock.calls.find(call=>call[1]?.action?.label==='Undo')?.[1].action;
 expect(undo).toBeTruthy();
 await click('Saturday');expect(button('Saturday proof')).toBeTruthy();
 let release!:()=>void,markSnapshot!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 const snapshotReady=new Promise<void>(resolve=>{markSnapshot=resolve;});
 const readPreview=fx.load.getMockImplementation()!;
 fx.load.mockImplementationOnce(async(...args:any[])=>{
  const result=await readPreview(...args);
  markSnapshot();await pending;return result;
 });
 try{
  await click('Friday');await snapshotReady;
  expect(button('Friday lemma')).toBeUndefined();
  await act(async()=>undo.onClick());
  expect(await fridayBlocks()).toHaveLength(0);
  expect(button('Friday lemma')).toBeTruthy();
  await act(async()=>release());
  expect(await fridayBlocks()).toHaveLength(0);
  expect(button('Friday lemma')).toBeTruthy();
  expect(button('Saturday proof')).toBeUndefined();
 }finally{release();await act(async()=>{});}
});
