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
import {planningGoalsQuery} from '../../../src/features/settings/v8/PlanningGoals';
import {PlanningGoals} from '../../../src/features/insights/v7/GoalEditor';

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



it.each([49,50])('Settings can reach the newest goal with %i earlier goals',async prior=>{
 for(let i=1;i<=prior;i++){
  const date=new Date(Date.UTC(2025,0,i)).toISOString().slice(0,10);
  await fx.goals!.createGoal({period:'custom',startDate:date,endDate:date,timeZone:'UTC',targetMinutes:60});
 }
 await fx.goals!.createGoal({period:'custom',startDate:'2026-11-29',endDate:'2026-12-06',timeZone:'UTC',targetMinutes:125});
 const v8=await planningGoalsQuery().queryFn();
 expect(v8).toHaveLength(prior+1);expect(v8.at(-1)?.targetMinutes).toBe(125);
 const reads=vi.spyOn(fx.goals!,'listGoals');
 await act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter><PlanningGoals/></MemoryRouter></QueryClientProvider>));
 const wanted=()=>[...host.querySelectorAll('li')].find(li=>/2 h 5 min/.test(li.textContent??''));
 const action=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>/more goals|next goals/i.test(b.textContent??''));
 if(!wanted()&&action)await act(async()=>action.click());
 console.log('settings goals',JSON.stringify({prior,visible:host.querySelectorAll('li').length,last:host.querySelector('li:last-child')?.textContent,pager:action?.textContent??null}));
 expect(wanted()?.querySelector('button')?.textContent).toBe('Edit');
 expect(reads.mock.calls.every(([query])=>query?.limit===50)).toBe(true);
 if(prior===50){
  const back=[...host.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent==='Previous goals');
  expect(back?.disabled).toBe(false);await act(async()=>back!.click());
  expect(host.querySelectorAll('li')).toHaveLength(50);expect(wanted()).toBeUndefined();
 }else expect(action).toBeUndefined();
});
