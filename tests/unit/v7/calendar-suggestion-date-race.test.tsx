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
const a='2026-12-11',b='2026-12-12';
let host:HTMLElement,root:ReturnType<typeof createRoot>;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();localStorage.clear();
 vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-10T09:00:00Z')});
 fx.study=createDemoStudyApi(true);fx.tasks=createDemoTaskApi();fx.plans=createDemoDayPlanApi(async snapshot=>snapshot,fx.study);
 const one=(await fx.tasks.createTask({title:'Lemmas',estimateMinutes:30})).record;
 const two=(await fx.tasks.createTask({title:'Examples',estimateMinutes:30})).record;
 const three=(await fx.tasks.createTask({title:'Saturday proofs',estimateMinutes:30})).record;
 fx.load.mockImplementation(async (date:string)=>{
  const rows=date===a?[one,two]:[three];
  const placements=rows.map((task,i)=>({taskId:task.id,date,start:date+'T'+(10+i)+':00:00.000Z',end:date+'T'+(10+i)+':30:00.000Z',minutes:30,part:1}));
  return {result:{placements,unplaced:[],days:[],placedTaskIds:rows.map(t=>t.id)},tasks:rows,entries:[],blocks:[]};
 });
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();vi.clearAllMocks();});
function CalendarDates(){
 const [date,setDate]=useState(a),[items,setItems]=useState<SuggestedBlock[]>([]);
 // Match DayGrid's date filter. The actual SuggestedBlock callbacks go to the banner's normal create and Undo paths.
 return <><button onClick={()=>setDate(b)}>Saturday</button><output>{date}</output>
   {items.filter(p=>p.start.slice(0,10)===date).map(p=><button key={p.id} onClick={p.onAccept}>{p.title}</button>)}
   <SuggestionsBanner inline date={date} zone="UTC" openPlanner={false} onChanged={()=>{}} onPlannerClosed={()=>{}} onSuggest={setItems}/></>;
}
const btn=(label:string)=>[...host.querySelectorAll('button')].find(n=>n.textContent===label);
async function click(label:string){expect(btn(label),label).toBeDefined();await act(async()=>btn(label)!.click());}
it.each([['same day',a],['changed day',b]])('Undo after %s keeps the visible date’s suggestions',async(caseName,date)=>{
 await act(async()=>root.render(<CalendarDates/>));
 await click('Lemmas');
 const list=()=>fx.study!.listCalendarBlocks({start:a+'T00:00:00Z',end:b+'T00:00:00Z'});
 expect((await list()).length).toBe(1);
 const action=fx.notify.mock.calls.find(v=>v[1]?.action?.label==='Undo')?.[1].action;
 expect(action).toBeTruthy();
 if(date===b){await click('Saturday');expect(btn('Saturday proofs')).toBeTruthy();}
 await act(async()=>action.onClick());
 expect(await list()).toHaveLength(0);
 console.log(caseName,'selected',host.querySelector('output')?.textContent,'buttons',[...host.querySelectorAll('button')].map(el=>el.textContent));
 expect.soft(btn(date===a?'Lemmas':'Saturday proofs')).toBeTruthy();
 if(date===b){
  await click('Add all');
  console.log('Saturday Add all result',fx.notify.mock.calls.at(-1)?.[0]);
  const blocks=await fx.study!.listCalendarBlocks({start:b+'T00:00:00Z',end:'2026-12-13T00:00:00Z'});
  console.log('Saturday blocks',blocks.map(block=>block.title));
  expect(blocks.map(block=>block.title)).toContain('Saturday proofs');
 }
});

function deferred(){
 let resolve!:()=>void;
 const promise=new Promise<void>(done=>{resolve=done;});
 return {promise,resolve};
}
it.each(['single','all'])('late Friday %s receipt keeps Saturday’s suggestions',async mode=>{
 const wait=deferred();
 const study=fx.study!,plans=fx.plans!;
 if(mode==='single'){
  const create=study.createCalendarBlock.bind(study);
  vi.spyOn(study,'createCalendarBlock').mockImplementationOnce(async request=>{
   const receipt=await create(request);await wait.promise;return receipt;
  });
 }else{
  const commit=plans.commitPlacements.bind(plans);
  vi.spyOn(plans,'commitPlacements').mockImplementationOnce(async request=>{
   const receipt=await commit(request);await wait.promise;return receipt;
  });
 }
 await act(async()=>root.render(<CalendarDates/>));
 await click(mode==='single'?'Lemmas':'Add all');
 expect(await study.listCalendarBlocks({start:a+'T00:00:00Z',end:b+'T00:00:00Z'})).toHaveLength(mode==='single'?1:2);
 await click('Saturday');
 expect(btn('Saturday proofs')).toBeTruthy();
 await act(async()=>wait.resolve());
 expect(btn('Saturday proofs')).toBeTruthy();
});
it('Undo refresh begun on Friday cannot overwrite Saturday if its read returns late',async()=>{
 await act(async()=>root.render(<CalendarDates/>));await click('Lemmas');
 const wait=deferred(),load=fx.load.getMockImplementation()!;
 fx.load.mockImplementationOnce(async(...args:any[])=>{const result=await load(...args);await wait.promise;return result;});
 const action=fx.notify.mock.calls.find(v=>v[1]?.action?.label==='Undo')![1].action;
 await act(async()=>action.onClick());
 await click('Saturday');
 expect(btn('Saturday proofs')).toBeTruthy();
 await act(async()=>wait.resolve());
 expect(btn('Saturday proofs')).toBeTruthy();
});
