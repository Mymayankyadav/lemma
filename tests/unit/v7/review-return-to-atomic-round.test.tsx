import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {Link,MemoryRouter,Route,Routes,useLocation} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import ReviewRoundV7 from '../../../src/features/review-run/v7/ReviewRoundV7';
import type {DurableRun} from '../../../src/features/review-run/v6/transport';
import type {GradeIntent} from '../../../src/features/review-run/v7/gradeIntent';
import type {RecordReviewInput} from '../../../src/data/types';

const f=vi.hoisted(()=>({
 owner:'00000000-0000-4000-8000-000000000001',
 a:'00000000-0000-4000-8000-000000000002',b:'00000000-0000-4000-8000-000000000003',
 intent:null as GradeIntent|null,confirming:false,doneA:false,writes:0,
 getRun:vi.fn(),confirm:vi.fn(),queries:{invalidateQueries:vi.fn()},
}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/authBoundary',()=>({authOwner:()=>f.owner,authGeneration:()=>1,onAccountChange:()=>()=>{}}));
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}));
vi.mock('../../../src/features/review-run/v6/adapter',()=>({
 getRun:f.getRun,resumeRun:vi.fn(),unpauseRun:vi.fn(),pauseRun:vi.fn(),lastGraded:()=>null,
}));
vi.mock('../../../src/features/review-run/v7/gradeIntent',()=>({
 savedGrade:(_owner:string,id:string)=>f.intent?.runId===id?f.intent:null,
 saveGrade:(run:DurableRun,input:RecordReviewInput)=>{
  f.intent={...input,operationId:'00000000-0000-4000-8000-000000000004',ownerId:f.owner,
   runId:run.id,runVersion:run.version,itemId:run.items[0].id,expectedVersion:1};
  return f.intent;
 },
 confirmGrade:f.confirm,
}));
vi.mock('@tanstack/react-query',()=>({
 useQuery:({queryKey}:{queryKey:unknown[]})=>({data:queryKey[6]?{
  cardId:queryKey[6],type:'basic',kind:'definition',front:'Question '+queryKey[6],back:'Answer',
 }:null}),
 useQueryClient:()=>f.queries,
}));
vi.mock('../../../src/data/hooks',()=>({
 useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:{ui:{}}}),useRecordReview:()=>({}),
}));
vi.mock('../../../src/lib/fsrs',()=>({
 scheduleConfig:()=>({}),preview:()=>Object.fromEntries([1,2,3,4].map(rating=>[rating,{delay:60000,card:{}}])),
}));
function round(id:string,done=false):DurableRun{
 return {
  id,status:done?'exhausted':'running',position:done?1:0,version:done?2:1,
  startedAt:'2026-12-10T10:00:00Z',endedAt:null,scopeLabel:id===f.a?'Round A':'Round B',
  items:[{id:'item-'+id,cardId:'card-'+id,position:0,expectedCardVersion:1,state:done?'graded':'pending',reviewId:done?71:null}],
  progress:{position:done?1:0,total:1,graded:done?1:0,skipped:0,remaining:done?0:1,done},
 };
}
function Location(){const location=useLocation();return <output>{location.pathname+location.search}</output>;}
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);localStorage.clear();sessionStorage.clear();
 f.intent=null;f.confirming=false;f.doneA=false;f.writes=0;f.confirm.mockReset();f.getRun.mockReset();
 f.getRun.mockImplementation(async(id:string)=>{
  // Model the real transport invariant when an old run header is combined
  // with items settled by a confirmation between its two network reads.
  if(id===f.a&&f.confirming)throw Error('Unadvanced run item already settled');
  return round(id,id===f.a&&f.doneA);
 });
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.clearAllMocks();vi.unstubAllGlobals();});
it.each(['fresh grade','manual retry','automatic recovery'] as const)(
 'waits before reading a reopened live round during %s',async action=>{
  let release!:()=>void;
  const acknowledgement=new Promise<void>(resolve=>{release=resolve;});
  if(action!=='fresh grade'){
   f.intent={operationId:'00000000-0000-4000-8000-000000000004',ownerId:f.owner,runId:f.a,runVersion:1,
    itemId:'item-'+f.a,cardId:'card-'+f.a,expectedVersion:1,rating:3,confidence:null,durationMs:1000,
    next:{} as RecordReviewInput['next']};
  }
  if(action==='manual retry')f.confirm.mockRejectedValueOnce(Error('Transient disconnection'));
  f.confirm.mockImplementationOnce(async()=>{
   f.confirming=true;
   await acknowledgement;
   f.doneA=true;f.confirming=false;f.intent=null;f.writes++;
   return {run:round(f.a,true),applied:true};
  });
  const current='/review/run?run='+f.a;
  const returnTo=action==='automatic recovery'?'/review/run?target=round&id='+f.a:current;
  const click=async(selector:string)=>{
   const node=host.querySelector<HTMLElement>(selector);expect(node,selector).toBeTruthy();
   await act(async()=>node!.click());
  };
  const readsA=()=>f.getRun.mock.calls.filter(([id])=>id===f.a).length;
  const calls=action==='manual retry'?2:1;
  try{
   await act(async()=>root.render(<MemoryRouter initialEntries={[current]}>
    <Location/><Link data-open-b to={'/review/run?run='+f.b}>Open B</Link><Link data-return-a to={returnTo}>Return A</Link>
    <Routes><Route path="/review/run" element={<ReviewRoundV7/>}/><Route path="/review/done" element={<p>Results</p>}/></Routes>
   </MemoryRouter>));
   if(action==='fresh grade'){
    await click('.v7-review-dock button');await click('button[data-grade="good"]');
   }else if(action==='manual retry'){
    const retry=[...host.querySelectorAll('button')].find(button=>button.textContent==='Retry grade confirmation');
    expect(retry).toBeDefined();await act(async()=>retry!.click());
    expect(f.confirm.mock.calls[1][0]).toEqual(f.confirm.mock.calls[0][0]);
   }
   expect(f.confirm).toHaveBeenCalledTimes(calls);expect(f.confirming).toBe(true);
   await click('a[data-open-b]');
   expect(host.querySelector('h1')?.textContent).toBe('Round B');
   await click('.v7-review-dock button');
   expect(host.querySelector<HTMLButtonElement>('button[data-grade="good"]')?.disabled).toBe(false);
   const beforeReturn=readsA();
   await click('a[data-return-a]');
   expect(host.querySelector('output')?.textContent).toBe(returnTo);
   expect(readsA()).toBe(beforeReturn);
   expect(host.textContent).not.toContain('No review in progress');
   expect(host.querySelector('button[data-grade="good"]')).toBeNull();
   expect(f.confirm).toHaveBeenCalledTimes(calls);
   await act(async()=>release());
   await vi.waitFor(()=>expect(host.textContent).toContain('Round saved. 1 graded; 0 skipped.'));
   expect(readsA()).toBe(beforeReturn+1);
   expect(f.confirm).toHaveBeenCalledTimes(calls);expect(f.writes).toBe(1);
  }finally{await act(async()=>release());}
 });
