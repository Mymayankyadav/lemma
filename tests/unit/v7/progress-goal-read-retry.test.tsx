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


it.each(['available','request failed'])('goal availability from mounted Progress: %s',async mode=>{
 await fx.study!.createManualStudyEntry({intent:'Existing December entry',intervals:[{kind:'focus',start:'2026-12-01T09:00:00Z',end:'2026-12-01T09:10:00Z'}]});
 await fx.goals!.createGoal({period:'custom',startDate:'2026-11-28',endDate:'2026-12-04',timeZone:'UTC',targetMinutes:125});
 const calls=vi.spyOn(fx.goals!,'listGoals');
 if(mode==='request failed')calls.mockRejectedValueOnce(new Error('Synthetic goal API timeout'));
 await act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={['/insights?range=7']}><ProgressV7/></MemoryRouter></QueryClientProvider>));await vi.waitFor(()=>expect(calls).toHaveBeenCalled());await act(async()=>{await new Promise(resolve=>setTimeout(resolve,40));});
 const area=host.querySelector('#progress-goals');const retry=[...host.querySelectorAll('button')].find(b=>/retry/i.test(b.textContent??''));
 console.log('goal list read',JSON.stringify({mode,ui:area?.textContent??host.textContent,retry:!!retry,total:(await fx.goals!.listGoals({limit:10})).total}));
 if(mode==='available')expect(area?.querySelector('[role=meter]')?.getAttribute('aria-valuemax')).toBe('125');
 else {
  expect(area?.textContent).not.toContain('No goals yet.');
  expect(host.querySelector('.v7-progress-figure')?.textContent).toBe('10 min');
  expect(retry).toBeTruthy();await act(async()=>retry!.click());
  await vi.waitFor(()=>expect(host.querySelector('#progress-goals [role=meter]')?.getAttribute('aria-valuemax')).toBe('125'));
 }
});
