import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {adaptLifeWorkspaceHome} from '../../../src/features/home/v7/readLifeTodayDay';
import {useTodayDay} from '../../../src/features/home/v7/useTodayDay';

const fake=vi.hoisted(()=>({blocks:vi.fn(),entries:vi.fn(),plans:vi.fn()}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listCalendarBlocks:fake.blocks,listStudyEntries:fake.entries})}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>({listPlans:fake.plans})}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:async()=>({reviews:[]})})}));
vi.mock('../../../src/features/planner/readTasks',()=>({readTasks:async()=>[]}));
vi.mock('../../../src/features/calendar/deadlines/load',()=>({loadCalendarDues:async()=>({deadlines:[],topics:[]})}));

function Today({day,zone='UTC'}:{day:string;zone?:string}){
 const {data}=useTodayDay(day,zone,true);
 return <p>{data?String(data.logged):'Loading'}</p>;
}

describe('V7 Today day cache',()=>{
 let client:QueryClient,root:ReturnType<typeof createRoot>,host:HTMLDivElement;
 const wait=async(check:()=>void)=>vi.waitFor(async()=>{await act(async()=>{});check();});
 async function mount(day:string|null,zone?:string){
  await act(async()=>{root.render(<QueryClientProvider client={client}>
   {day&&<Today day={day} zone={zone}/>}
  </QueryClientProvider>);});
 }
 beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  publishAuth({id:'first-owner'});
  fake.blocks.mockReset().mockResolvedValue([]);
  fake.entries.mockReset().mockResolvedValue([]);
  fake.plans.mockReset().mockResolvedValue({items:[{id:'closed',planDate:'2026-11-25',status:'closed'}],total:1,nextCursor:null});
  client=new QueryClient({defaultOptions:{queries:{networkMode:'always'}}});
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
 });
 afterEach(()=>{
  act(()=>root.unmount());host.remove();client.clear();vi.unstubAllGlobals();
 });
 it('both Today reads preserve the drift exclusions on the saved timer',async()=>{
  vi.useFakeTimers({toFake:['Date']});
  try{
   const study=createDemoStudyApi(true);
   vi.setSystemTime(new Date('2026-11-25T08:00:00Z'));
   let entry=(await study.startStudyEntry({intent:'Local sample',source:'timer'})).record;
   vi.setSystemTime(new Date('2026-11-25T08:45:00Z'));
   entry=(await study.excludeMinutes(entry.id,entry.version,15,'Interruption')).record;
   vi.setSystemTime(new Date('2026-11-25T09:00:00Z'));
   const saved=(await study.saveStudyEntry(entry.id,entry.version)).record;
   fake.entries.mockResolvedValue([saved]);
   await mount('2026-11-25');
   await wait(()=>expect(host.textContent).not.toBe('Loading'));
   const wire={id:saved.id,status:saved.status,source:saved.source,version:saved.version,intent:saved.intent,
    created_at:saved.createdAt,updated_at:saved.updatedAt,saved_at:saved.savedAt,excluded_intervals:saved.excludedIntervals,
    study_intervals:saved.intervals.map(i=>({id:i.id,kind:i.kind,started_at:i.start,ended_at:i.end}))};
   const home=adaptLifeWorkspaceHome({projects:[],todayWorkspace:{day:'2026-11-25',zone:'UTC',subjects:[],blocks:[],tasks:[],topics:[],entries:[wire]}},false);
   expect([Number(host.textContent),home.todayWorkspace?.logged]).toEqual([45,45]);
  }finally{vi.useRealTimers();}
 });
});
