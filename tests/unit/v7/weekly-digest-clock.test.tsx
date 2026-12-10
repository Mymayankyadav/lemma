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
import WeekV7 from '../../../src/features/week/v7/WeekV7';
vi.mock('../../../src/flags',()=>({isFlagOn:(key:string)=>key==='v7Week'}));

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


it.each(['mount after both sessions','retry later'])('weekly digest counts the records returned by a successful read: %s',async mode=>{
 const at=(value:string)=>vi.setSystemTime(new Date('2026-12-07T'+value+':00Z'));
 const add=(label:string,a:string,b:string)=>fx.study!.createManualStudyEntry({intent:label,intervals:[{kind:'focus',start:'2026-12-07T'+a+':00Z',end:'2026-12-07T'+b+':00Z'}]});
 const mount=async()=>act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter><WeekV7/></MemoryRouter></QueryClientProvider>));
 at('09:05');await add('Early session','08:00','08:15');
 const list=vi.spyOn(fx.study!,'listStudyEntries');
 if(mode==='retry later'){
  list.mockRejectedValueOnce(new Error('Synthetic unavailable list'));await mount();
  expect(host.querySelector('[role=alert]')).toBeTruthy();
 }
 at('10:30');await add('Late session','09:15','09:45');
 if(mode==='retry later')await act(async()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Try again')!.click());
 else await mount();
 const stats=host.querySelector('.v7-progress-stats')?.textContent;
 const rows=await fx.study!.listStudyEntries({start:'2026-12-07T00:00:00Z',end:'2026-12-08T00:00:00Z'});
 expect(rows).toHaveLength(2);console.log('weekly digest',mode,stats);
 expect(stats).toContain('45 min');
});
