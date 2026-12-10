import {beforeEach,expect,it,vi} from 'vitest';
import {resumeDurableRun} from '../../../src/features/review-run/v6/transport';
import {openStudyTarget} from '../../../src/features/review-run/v7/scopedRound';
import {beginGradeFlight,waitForRunMutations} from '../../../src/features/review-run/inFlightGrade';
import type {DurableRun} from '../../../src/features/review-run/v6/transport';

const f=vi.hoisted(()=>({
 a:'00000000-0000-4000-8000-000000000002',b:'00000000-0000-4000-8000-000000000003',
 concept:'00000000-0000-4000-8000-000000000004',owner:'00000000-0000-4000-8000-000000000001',
 settled:false,headers:0,items:0,discovered:false,getRun:vi.fn(),rpc:vi.fn(),from:vi.fn(),
}));
vi.mock('../../../src/data',()=>({getApi:()=>({})}));
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}));
vi.mock('../../../src/data/authBoundary',()=>({authGeneration:()=>1,authOwner:()=>f.owner}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({from:f.from,rpc:f.rpc})}));
vi.mock('../../../src/data/live/helpers',()=>({
 owner:async()=>f.owner,checked:(result:{data:unknown})=>result.data,
}));
vi.mock('../../../src/features/review-run/v6/adapter',()=>({getRun:f.getRun,unpauseRun:vi.fn()}));
vi.mock('../../../src/features/review-run/v6/demo',()=>({demoScopedRun:vi.fn(),demoStart:vi.fn()}));

function run(id:string):DurableRun{
 const done=id===f.a&&f.settled;
 return {
  id,status:done?'exhausted':'running',position:done?1:0,version:done?2:1,
  startedAt:'2026-12-10T10:00:00Z',endedAt:null,target:{kind:'concept',id:f.concept},
  items:[{id:'00000000-0000-4000-8000-000000000005',cardId:'00000000-0000-4000-8000-000000000006',
   position:0,expectedCardVersion:1,state:done?'graded':'pending',reviewId:done?71:null}],
  progress:{position:done?1:0,total:1,graded:done?1:0,skipped:0,remaining:done?0:1,done},
 };
}
beforeEach(()=>{
 sessionStorage.clear();f.settled=false;f.headers=0;f.items=0;f.discovered=false;
 f.getRun.mockReset().mockImplementation(async(id:string)=>{
  if(id===f.a&&!f.settled)throw Error('Unadvanced run item already settled');
  return run(id);
 });
 f.rpc.mockReset().mockImplementation(async(_name:string,input:{p_operation_id:string})=>{
  f.discovered=true;
  return {data:{operationId:input.p_operation_id,status:'applied',runId:f.a},error:null};
 });
 f.from.mockReset().mockImplementation((table:string)=>{
  const query:Record<string,unknown>={
   select:()=>query,eq:()=>query,in:()=>query,order:()=>query,
   limit:async()=>{f.discovered=true;return {data:[{id:f.a}],error:null};},
   maybeSingle:async()=>{
    f.headers++;
    return {data:{id:f.a,position:f.settled?1:0,status:f.settled?'exhausted':'running',version:f.settled?2:1,
     filters:{},started_at:'2026-12-10T10:00:00Z',ended_at:null},error:null};
   },
   range:async()=>{
    f.items++;
    return {data:[{id:'00000000-0000-4000-8000-000000000005',card_id:'00000000-0000-4000-8000-000000000006',
     position:0,expected_card_version:1,state:'graded',review_id:71}],error:null};
   },
  };
  expect(['review_runs','review_run_items']).toContain(table);
  return query;
 });
});

it('waits after bare-resume identity discovery and before the real split run read',async()=>{
 const finish=beginGradeFlight({account:1,runId:f.a,itemId:'first',version:1})!;
 // Capture errors immediately too, so a broken implementation cannot leave a rejected promise unobserved.
 const result=resumeDurableRun(id=>waitForRunMutations(1,id)).then(value=>({value}),error=>({error}));
 try{
  await vi.waitFor(()=>expect(f.discovered).toBe(true));
  expect(f.headers).toBe(0);expect(f.items).toBe(0);
  f.settled=true;finish();
  const restored=await result;
  expect(restored).toHaveProperty('value');
  expect('value' in restored&&restored.value?.progress).toMatchObject({graded:1,done:true});
  expect(f.headers).toBe(1);expect(f.items).toBe(1);
 }finally{f.settled=true;finish();await result;}
});

it('waits after target discovery while an unrelated round remains readable',async()=>{
 const finish=beginGradeFlight({account:1,runId:f.a,itemId:'first',version:1})!;
 const result=openStudyTarget({kind:'concept',id:f.concept}).then(value=>({value}),error=>({error}));
 try{
  await vi.waitFor(()=>expect(f.discovered).toBe(true));
  expect(f.getRun).not.toHaveBeenCalled();
  expect((await openStudyTarget({kind:'round',id:f.b}))?.id).toBe(f.b);
  expect(f.getRun.mock.calls.map(([id])=>id)).toEqual([f.b]);
  f.settled=true;finish();
  const restored=await result;
  expect(restored).toHaveProperty('value');
  expect('value' in restored&&restored.value?.progress).toMatchObject({graded:1,done:true});
  expect(f.getRun.mock.calls.map(([id])=>id)).toEqual([f.b,f.a]);
 }finally{f.settled=true;finish();await result;}
});
