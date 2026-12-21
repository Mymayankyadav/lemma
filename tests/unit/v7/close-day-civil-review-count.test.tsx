import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider,useQuery} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {publishAuth} from '../../../src/data/authBoundary';
import type {InsightAggregate,InsightData} from '../../../src/data/types';
import type {InsightDays} from '../../../src/data/api';
import {useReviewEstimate} from '../../../src/features/review/v6/estimate';
import CloseDayV7 from '../../../src/features/ritual/v7/CloseDayV7';
import ProgressV7 from '../../../src/features/insights/v7/ProgressV7';

const fx=vi.hoisted(()=>({db:{auth:{getUser:vi.fn()},rpc:vi.fn(),from:vi.fn()},read:vi.fn(),count:vi.fn()}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/local-worker-unused'}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>fx.db}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:fx.read,getReviewCountInRange:fx.count})}));
vi.mock('../../../src/data/hooks',()=>({
 useSettings:()=>({data:{timeZone:'UTC',rolloverHour:0,ui:{}},isPending:false}),
 useSubjects:()=>({data:[]}),useHome:()=>({data:{due:1}}),
 useInsightData:(days:InsightDays)=>useQuery({queryKey:['insights',days],queryFn:()=>fx.read(days)}),
}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({mode:'demo',listStudyEntries:async()=>[],listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/study-goals',()=>({getGoalApi:()=>({listGoals:async()=>({items:[]})})}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>({listPlans:async()=>({items:[]})})}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>({listThoughts:async()=>({items:[]})})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[]})})}));
vi.mock('../../../src/features/calendar/v7/suggestions',()=>({loadSuggestions:async()=>({result:{placements:[]}})}));
vi.mock('../../../src/features/practice/Page',()=>({loadAllPracticeTopics:async()=>[]}));
const stamp='2026-12-01T12:00:00Z',date=stamp.slice(0,10);
const raw:InsightData={reviews:[2,3].map(rating=>({reviewedAt:stamp,rating:rating as 2|3,
 stateBefore:2,confidence:null,durationMs:60_000,projectId:'local'})),sessions:[],projects:[],misconceptions:[],
 checkpointEvents:[1,2,3].map(n=>({at:stamp,kind:'demonstrated',checkpointCode:'D'+n,projectId:'local'}))};
const aggregate:InsightAggregate={days:7,reviews:2,right:2,reviewDays:[{date,count:2,right:2,again:0,hard:1,good:1,easy:0}],
 calibration:[],sessions:0,minutes:0,typicalSession:null,subjectMinutes:[],checkpointDays:[{date,demonstrated:3,rechecked:0}],mostRevisited:null};
let host:HTMLElement,root:ReturnType<typeof createRoot>,cache:QueryClient;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date'],now:new Date(stamp)});
 fx.db.auth.getUser.mockResolvedValue({data:{user:{id:'local-owner'}},error:null});
 const query={select:vi.fn(),eq:vi.fn(),is:vi.fn(),gte:vi.fn(),lt:vi.fn(),lte:vi.fn()};
 for(const op of ['select','eq','is','gte','lt'] as const)query[op].mockReturnValue(query);
 query.lte.mockResolvedValue({error:null,count:2,data:null});
 fx.db.from.mockReturnValue(query);fx.count.mockImplementation((start,end)=>new LiveAdapter().getReviewCountInRange(start,end));
 fx.db.rpc.mockResolvedValue({data:aggregate,error:null});fx.read.mockImplementation((days:InsightDays)=>new LiveAdapter().getInsightData(days));
 publishAuth({id:'local-owner'});cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();cache.clear();vi.unstubAllGlobals();vi.useRealTimers();vi.clearAllMocks();});
async function mount(path:string,component:React.ReactNode){
 await act(async()=>root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={[path]}>{component}</MemoryRouter></QueryClientProvider>));
 for(let i=0;i<3;i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
}
for(const mode of ['raw control','live aggregate'] as const){
 const prepare=()=>{if(mode==='raw control'){fx.read.mockResolvedValue(raw);fx.count.mockResolvedValue(2);}};
 it(mode+' · Close Day reports reviews answered on the selected civil day',async()=>{
  prepare();await mount('/today/close?date='+date,<CloseDayV7/>);
  const label=host.querySelector('.v7-cd-figure')?.getAttribute('aria-label');
  console.log(mode,'close day',label);
  expect(label).toBe('2 reviews answered today');
  if(mode==='live aggregate'){
   expect(fx.db.from).toHaveBeenCalledWith('reviews');
   const query=fx.db.from.mock.results[0].value;
   expect(query.select).toHaveBeenCalledWith('id',{count:'exact',head:true});
   expect(query.eq).toHaveBeenCalledWith('user_id','local-owner');
   expect(query.is).toHaveBeenCalledWith('undone_at',null);
   expect(query.gte).toHaveBeenCalledWith('reviewed_at','2026-12-01T00:00:00.000Z');
   expect(query.lt).toHaveBeenCalledWith('reviewed_at','2026-12-02T00:00:00.000Z');
   expect(query.lte).toHaveBeenCalledWith('reviewed_at','now');
  }
 });
}
