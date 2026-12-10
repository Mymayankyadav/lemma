import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createDemoGoalApi} from '../../../src/data/study-goals/demo';
import type {StudyApi} from '../../../src/data/study/contract';
import type {GoalApi} from '../../../src/data/study-goals/contract';
import ProgressV7 from '../../../src/features/insights/v7/ProgressV7';

const fx=vi.hoisted(()=>({study:null as StudyApi|null,goals:null as GoalApi|null}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-local-worker'}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>fx.study}));
vi.mock('../../../src/data/study-goals',()=>({getGoalApi:()=>fx.goals}));
vi.mock('../../../src/data/hooks',()=>({
 useSettings:()=>({data:{timeZone:'UTC',ui:{}},isPending:false}),useSubjects:()=>({data:[]}),
 useHome:()=>({data:{due:0}}),
 useInsightData:()=>({data:{reviews:[],sessions:[],checkpointEvents:[],projects:[],misconceptions:[]}}),
}));
let host:HTMLElement,root:ReturnType<typeof createRoot>,cache:QueryClient;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-01T12:00:00Z')});
 sessionStorage.clear();localStorage.clear();publishAuth({id:'synthetic-owner'});
 fx.study=createDemoStudyApi(true);fx.goals=createDemoGoalApi(true);
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
});
afterEach(()=>{act(()=>root.unmount());host.remove();cache.clear();vi.useRealTimers();vi.unstubAllGlobals();});


async function renderProgress(){
 await act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={['/insights?range=7']}><ProgressV7/></MemoryRouter></QueryClientProvider>));
 await vi.waitFor(async()=>{await act(async()=>{});expect(host.querySelector('#progress-goals')).toBeTruthy()});
}
it.each([9,10])('%i earlier custom goals retain the newer active goal',async past=>{
 const fmt=(n:number)=>'2026-01-'+String(n).padStart(2,'0');
 for(let i=1;i<=past;i++)await fx.goals!.createGoal({period:'custom',startDate:fmt(i),endDate:fmt(i),timeZone:'UTC',targetMinutes:20});
 const current=await fx.goals!.createGoal({period:'custom',startDate:'2026-11-28',endDate:'2026-12-04',timeZone:'UTC',targetMinutes:125});
 const all=await fx.goals!.listGoals({limit:50});expect(all.items).toHaveLength(past+1);expect(all.items.at(-1)?.id).toBe(current.record.id);
 const read=vi.spyOn(fx.goals!,'listGoals');
 await renderProgress();
 const pageButton=(label:string)=>Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent===label);
 const meter=()=>host.querySelector('#progress-goals [role="meter"]')?.getAttribute('aria-valuemax');
 if(past===10){
  expect(host.querySelector('#progress-goals')?.textContent).not.toContain('No goals yet.');
  const next=pageButton('Next goals');
  expect(next).toBeDefined();
  await act(async()=>next!.click());await vi.waitFor(()=>expect(meter()).toBe('125'));
  expect(read.mock.calls[1][0]?.cursor).toBeTruthy();
  expect(pageButton('Next goals')?.disabled).toBe(true);
  await act(async()=>pageButton('Previous goals')!.click());
  await vi.waitFor(()=>expect(host.querySelectorAll('.v7-goals-past li')).toHaveLength(10));
  expect(pageButton('Previous goals')?.disabled).toBe(true);
 }else{
  expect(meter()).toBe('125');
  expect(pageButton('Next goals')).toBeUndefined();
 }
 expect(read.mock.calls.every(([query])=>query?.limit===10)).toBe(true);
});
