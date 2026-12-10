import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LiveAdapter} from '../../../src/data/live/adapter';
import RoundCompleteV7 from '../../../src/features/review-done/v7/RoundCompleteV7';
import {grade,gradeDatabase,ownerId} from './review-grades-fixture';
import type {DurableRun} from '../../../src/features/review-run/v6/transport';
import type {InsightAggregate,InsightData} from '../../../src/data/types';

const state=vi.hoisted(()=>({
 db:null as unknown as ReturnType<typeof gradeDatabase>,
 api:{getInsightData:vi.fn(),getReviewForecast:vi.fn(),getRunReviewGrades:vi.fn()},getRun:vi.fn(),
}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>state.db}));
vi.mock('../../../src/data',()=>({getApi:()=>state.api}));
vi.mock('../../../src/data/hooks',()=>({
 useSettings:()=>({data:{ui:{},timeZone:'UTC'}}),
 useDeckTree:()=>({data:[]}),useReviewItems:()=>({data:[]}),
}));
vi.mock('../../../src/features/review-run/v6/adapter',()=>({getRun:state.getRun}));
vi.mock('../../../src/platform/permissions',()=>({offerNotificationsOnce:vi.fn()}));
vi.mock('../../../src/ui/v7/haptics',()=>({haptic:vi.fn()}));
vi.mock('../../../src/ui/v7/sounds',()=>({soundsOn:()=>false,playSound:vi.fn()}));

const aggregate:InsightAggregate={
 days:30,reviews:2,right:1,reviewDays:[{date:'2026-12-01',count:2,again:1,hard:0,good:1,easy:0,right:1}],
 calibration:[],sessions:0,minutes:0,typicalSession:null,subjectMinutes:[],checkpointDays:[],mostRevisited:null,
};
const reviews:InsightData['reviews']=[
 {reviewedAt:'2026-12-01T10:00:05Z',rating:3,stateBefore:2 as never,confidence:null,durationMs:5000,projectId:'p'},
 {reviewedAt:'2026-12-01T10:10:00Z',rating:1,stateBefore:2 as never,confidence:null,durationMs:7000,projectId:'p'},
];
const run:DurableRun={
 id:'00000000-0000-4000-8000-000000000033',version:3,status:'exhausted',position:2,
 startedAt:'2026-12-01T10:00:00Z',endedAt:'2026-12-01T10:10:00Z',
 items:[1,2].map((id,position)=>({id:'item-'+id,cardId:'card-'+id,expectedCardVersion:1,position,state:'graded',reviewId:id})),
 progress:{position:2,total:2,graded:2,skipped:0,remaining:0,done:true},
};
let host:HTMLDivElement,root:Root,query:QueryClient;
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();sessionStorage.clear();
 state.db=gradeDatabase([grade(1,3,5000),grade(2,1,7000),grade(3,4,30000)]);
 state.db.rpc.mockImplementation(async(name:string)=>{
  if(name!=='insights')throw Error('Unexpected RPC '+name);
  return {data:aggregate,error:null};
 });
 state.api.getInsightData.mockImplementation((days:1|7|30|90)=>new LiveAdapter().getInsightData(days));
 state.api.getRunReviewGrades.mockImplementation(ids=>new LiveAdapter().getRunReviewGrades(ids));
 state.api.getReviewForecast.mockResolvedValue([]);state.getRun.mockResolvedValue(run);
 query=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());query.clear();host.remove();vi.clearAllMocks();});

it.each(['raw demo control','actual live adapter'] as const)('%s preserves saved round results',async(mode)=>{
 if(mode==='raw demo control')state.api.getInsightData.mockResolvedValue({reviews,sessions:[],checkpointEvents:[],projects:[],misconceptions:[]});
 await act(async()=>root.render(<QueryClientProvider client={query}><MemoryRouter initialEntries={['/review/done?run='+run.id]}><RoundCompleteV7/></MemoryRouter></QueryClientProvider>));
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});
 const values=[...host.querySelectorAll('.v7-rc-tiles .v7-figure-m')].map(n=>n.textContent);

 expect(values).toEqual(['2','0:12','50%']);
 expect(host.querySelector('[aria-label="How the round went"]')).not.toBeNull();
});


it('reads only owned, non-undone, requested receipt IDs in batches of at most 50',async()=>{
 const ids=Array.from({length:52},(_,i)=>i+1);
 state.db=gradeDatabase(ids.map(id=>grade(id,3,1000)).concat([
  grade(1,1,4000,{user_id:'another-local-owner'}),grade(2,1,5000,{undone_at:'2026-12-01T10:11Z'}),grade(75,1,3000),
 ]));
 const result=await new LiveAdapter().getRunReviewGrades([...ids,1]);
 expect(result).toHaveLength(52);
 expect(result.every(row=>row.rating===3)).toBe(true);
 expect(state.db.traces.map(trace=>[trace.columns,trace.ids.length,trace.owner])).toEqual([
  ['rating,duration_ms',50,ownerId],['rating,duration_ms',2,ownerId],
 ]);
});
