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

it.each([['recent control','2026-11-30'],['early in the same year','2026-01-10']])(
 'includes saved focus %s in a displayed annual custom goal',async(_label,date)=>{
  await fx.goals!.createGoal({period:'custom',startDate:'2026-01-01',endDate:'2026-12-31',timeZone:'UTC',targetMinutes:60});
  await fx.study!.createManualStudyEntry({intent:'Saved study',intervals:[{kind:'focus',start:date+'T09:00:00Z',end:date+'T10:00:00Z'}]});
  const all=await fx.study!.listStudyEntries({start:'2026-01-01T00:00:00Z',end:'2027-01-01T00:00:00Z'});
  expect(all).toHaveLength(1);
  const read=vi.spyOn(fx.study!,'listStudyEntries');
  await act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={['/insights?range=7']}><ProgressV7/></MemoryRouter></QueryClientProvider>));
  await vi.waitFor(async()=>{await act(async()=>{});expect(host.querySelector('#progress-goals [role="meter"]')).toBeTruthy();},{timeout:10000});
  const meter=host.querySelector('#progress-goals [role="meter"]')!;
  console.log(date,'queried ranges',read.mock.calls,'goal value',meter.getAttribute('aria-valuetext'));
  expect(meter.getAttribute('aria-valuenow')).toBe('60');
  expect(host.querySelector('#progress-goals')?.textContent).toContain('Reached');
 },15000);
