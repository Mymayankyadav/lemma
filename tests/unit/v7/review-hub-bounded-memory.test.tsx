import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,expect,it,vi} from 'vitest';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {gradeDatabase,grade,ownerId,day} from './review-grades-fixture';
import ReviewHubV7 from '../../../src/features/review/v7/ReviewHubV7';

const ctl=vi.hoisted(()=>({insights:vi.fn(),rpc:vi.fn(),db:null as unknown as ReturnType<typeof gradeDatabase>}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>ctl.db}));
vi.mock('../../../src/data',()=>({getApi:()=>({getInsightData:ctl.insights,getPathReviewForecast:async()=>[],
 getMedianAnswerMs:(start:string,end:string)=>new LiveAdapter().getMedianAnswerMs(start,end)})}));
vi.mock('../../../src/data/hooks',async importOriginal=>{
 const actual=await importOriginal<typeof import('../../../src/data/hooks')>();
 return {...actual,useSettings:()=>({data:{reviewsPerDay:50,timeZone:'UTC',rolloverHour:4},isSuccess:true}),useHome:()=>({data:{projects:[]}}),
 useDeckTree:()=>({data:[{key:'project:algebra',label:'Algebra',due:1,children:[]}],isSuccess:true}),
 useReviewItems:()=>({data:[{cardId:'i',projectSlug:'algebra',state:{state:2}}]})}
});
vi.mock('../../../src/features/review-run/v6/adapter',()=>({resumeRun:async()=>null}));
vi.mock('../../../src/features/review/v7/useStartRound',()=>({useStartRound:()=>({start:()=>{},busy:false,issue:null})}));
vi.mock('../../../src/features/review/v6/estimate',()=>({useReviewEstimate:()=>1}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/ui/v7/savedCopy',()=>({useSavedCopyAt:()=>null}));
afterEach(()=>{vi.clearAllMocks();sessionStorage.clear();localStorage.clear()});
it.each(['empty aggregate','raw control','actual live aggregate'])('%s shows actual thirty-day memory',async mode=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});window.scrollTo=()=>{};
 const empty=mode==='empty aggregate',raw=mode==='raw control';
 const rows=[1,2,4,3].map((rating,i)=>({rating,durationMs:4000+i*1000,reviewedAt:'2026-12-03T10:00:00Z',projectId:'p',stateBefore:2,confidence:null}));
 const agg={days:30,reviews:empty?0:4,right:empty?0:3,reviewDays:empty?[]:[{date:'2026-12-03',count:4,right:3,again:1,hard:1,good:1,easy:1}],calibration:[],sessions:0,minutes:0,typicalSession:null,subjectMinutes:[],checkpointDays:[],mostRevisited:null};
 ctl.db=gradeDatabase([4000,5000,6000,7000].map((ms,i)=>grade(i+1,3,ms)).concat([grade(50,1,0),grade(51,3,800000),grade(52,3,10000,{reviewed_at:'2000-01-01T00:00:00Z'}),grade(53,1,500,{user_id:'other'}),grade(54,2,100,{undone_at:day})]));
 ctl.db.rpc=ctl.rpc;
 ctl.rpc.mockImplementation(async(name,args)=>{expect([name,args]).toEqual(['insights',{p_days:30}]);return {data:agg,error:null}});
 ctl.insights.mockImplementation(async(days:30)=>raw?{reviews:rows,sessions:[],checkpointEvents:[],projects:[],misconceptions:[]}:await new LiveAdapter().getInsightData(days));
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/review']}><ReviewHubV7/></MemoryRouter></QueryClientProvider>));
  await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10))});expect(client.getQueryState(['insights',30])?.status).toBe('success')});
  await vi.waitFor(async()=>{
   await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
   const section=host.querySelector('[aria-label="Memory, last 30 days"]');
   const values=Array.from(section?.querySelectorAll('strong')??[],e=>e.textContent?.replace(/\s+/g,''));
   // Port to current main: since OS-L70 an empty history shows its own note instead of three empty tiles.
   if(empty)expect([values,section?.textContent?.includes('Stats appear after your first reviews')]).toEqual([[],true]);
   else expect(values).toEqual(['75%','4','6s']);
  });
  if(!empty&&!raw)expect(ctl.db.traces.map(q=>[q.owner,q.head,q.range])).toEqual([[ownerId,true,[]],[ownerId,false,[1,2]]]);
 }finally{await act(async()=>root.unmount());host.remove();client.clear()}
});
