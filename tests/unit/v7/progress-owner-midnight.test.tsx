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
 await act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={['/insights?range=day']}><ProgressV7/></MemoryRouter></QueryClientProvider>));
 await vi.waitFor(async()=>{await act(async()=>{});expect(host.querySelector('#progress-goals')).toBeTruthy()},{timeout:5000});
}

it.each(['same date','after owner midnight','newly mounted after midnight'])('Progress updates Today after refetch %s',async target=>{
 vi.setSystemTime(new Date('2026-12-07T23:40:00Z'));
 const add=(intent:string,start:string,end:string)=>fx.study!.createManualStudyEntry({intent,intervals:[{kind:'focus',start,end}]});
 await add('Monday', '2026-12-07T10:00:00Z','2026-12-07T10:20:00Z');
 if(target!=='newly mounted after midnight')await renderProgress();
 if(target!=='same date'){
  vi.setSystemTime(new Date('2026-12-08T00:35:00Z'));
  await add('Tuesday', '2026-12-08T00:01:00Z','2026-12-08T00:31:00Z');
  if(target==='newly mounted after midnight')await renderProgress();
  else await act(async()=>{await cache.invalidateQueries();window.dispatchEvent(new Event('focus'));});
 }

 await vi.waitFor(()=>expect(host.querySelector('.v7-progress-meta-row')?.textContent).toContain('Focused · Today'));
 const actual=host.querySelector('.v7-progress-figure')?.textContent;
 console.log('owner Today subtotal',JSON.stringify({target,clock:new Date().toISOString(),actual,range:host.querySelector('.v7-progress-meta-row')?.textContent}));
 const expected=target==='same date'?'20 min':'30 min';
 // React Query publishes the new selection asynchronously, after the stable label is already visible.
 await vi.waitFor(async()=>{await act(async()=>{});expect(host.querySelector('.v7-progress-figure')?.textContent).toBe(expected);},{timeout:2000});
});

it('includes an entry saved after the initial same-day query when it refetches',async()=>{
 vi.setSystemTime(new Date('2026-12-07T09:05:00Z'));
 await fx.study!.createManualStudyEntry({intent:'Earlier session',intervals:[{kind:'focus',start:'2026-12-07T08:00:00Z',end:'2026-12-07T08:15:00Z'}]});
 await renderProgress();expect(host.querySelector('.v7-progress-figure')?.textContent).toBe('15 min');
 vi.setSystemTime(new Date('2026-12-07T10:30:00Z'));
 await fx.study!.createManualStudyEntry({intent:'New saved session',intervals:[{kind:'focus',start:'2026-12-07T09:15:00Z',end:'2026-12-07T09:45:00Z'}]});
 await act(async()=>{await cache.invalidateQueries();});
 await vi.waitFor(()=>expect(host.querySelector('.v7-progress-figure')?.textContent).toBe('45 min'),{timeout:2000});
});
