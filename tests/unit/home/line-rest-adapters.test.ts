import {beforeEach,expect,it,vi} from 'vitest';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import {createLiveDayPlanApi} from '../../../src/data/day-plans/live';
import {changeTodayCapacity,demoCapacityOverrides} from '../../../src/data/adaptive/capacity-override';

let mode='demo';
vi.mock('../../../src/data/mode',()=>({getMode:()=>mode,getDemoProfile:()=>null}));
const rpc=vi.fn(),read=vi.fn();
vi.mock('../../../src/data/live/client',()=>({
  liveClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:read})})}),rpc}),
}));
const day='2026-12-24',zone='Asia/Kolkata';
const id='11111111-1111-4111-8111-111111111111';
beforeEach(()=>{mode='demo';sessionStorage.clear();read.mockReset();rpc.mockReset();});

it('changes the flag of a committed demo plan without losing other ritual keys or previewed items',async()=>{
  const snapshot={sources:[{resource:'tasks' as const,id:'t1',version:1}]};
  const api=createDemoDayPlanApi(async()=>snapshot);
  const {record:plan}=await api.createPlan({planDate:day,timeZone:zone,ritual:{restDay:false,note:'A'}});
  const next=await api.previewPlan(plan.id,plan.version,[{taskId:'t1',disposition:'unplaced',reason:'later',position:0}],snapshot);
  const {record:committed}=await api.commitPlan(plan.id,next.record.version);
  const prior=await api.listItems(plan.id);
  const {record:off}=await api.setRestDay!(plan.id,committed.version,true);
  expect(off).toMatchObject({status:'committed',ritual:{restDay:true,note:'A'}});
  await expect(api.setRestDay!(plan.id,committed.version,false)).rejects.toMatchObject({code:'conflict'});
  const {record:restored}=await api.setRestDay!(plan.id,off.version,false);
  expect(restored.ritual).toEqual(committed.ritual);
  expect(await api.listItems(plan.id)).toEqual(prior);
  const {record:closed}=await api.closePlan(plan.id,restored.version);
  await expect(api.setRestDay!(plan.id,closed.version,true)).rejects.toThrow();
});

it('validates the owner command and requires its journal and exact written version',async()=>{
  mode='live';
  const api=createLiveDayPlanApi();
  const row={id,plan_date:day,time_zone:zone,intention:'',capacity_minutes:90,availability:{sources:[]},
    status:'committed',closed_at:null,tomorrow_first_task_id:null,ritual:{restDay:true},version:5,
    created_at:'2026-12-24T09:00:00Z',updated_at:'2026-12-24T09:10:00Z'};
  rpc.mockResolvedValueOnce({data:{status:'ok',actionNo:11,plan:row}});
  await expect(api.setRestDay!(id,4,true)).resolves.toMatchObject({record:{id,version:5},actionNo:11});
  expect(rpc).toHaveBeenCalledWith('day_rest_command',{p:{resource:'day_plans',operation:'rest',schemaVersion:1,
    operationId:expect.any(String),target:{id},expectedVersion:4,patch:{restDay:true}}});
  rpc.mockResolvedValueOnce({data:{status:'conflict'}});
  await expect(api.setRestDay!(id,4,null)).rejects.toMatchObject({code:'conflict'});
  rpc.mockResolvedValueOnce({data:{status:'ok',actionNo:11,plan:row}});
  await expect(api.setRestDay!(id,5,true)).rejects.toThrow();
});

it('removes a demo override that was absent, leaves tomorrow untouched, and refuses a later change',async()=>{
  const tomorrow='2026-12-25';
  await changeTodayCapacity(tomorrow,60);
  const first=await changeTodayCapacity(day,0);
  await first.undo();
  expect(demoCapacityOverrides()).toEqual({[tomorrow]:60});
  const second=await changeTodayCapacity(day,120);
  await changeTodayCapacity(day,90);
  await expect(second.undo()).rejects.toThrow();
  expect(demoCapacityOverrides()[day]).toBe(90);
});

it.each([false,true])('restores the previous live override (present %s) from the authoritative receipt',async present=>{
  mode='live';
  const prior=present?{id,version:11,minutes:70,reason:'Earlier choice'}:null;
  const after={id,version:present?12:1};
  read.mockResolvedValueOnce({data:prior}).mockResolvedValue({data:after});
  const random=vi.spyOn(crypto,'randomUUID').mockReturnValue(id);
  rpc.mockResolvedValueOnce({data:{status:'ok',changed:[after]}})
    .mockResolvedValueOnce({data:{status:'ok',changed:[{id,version:after.version+1}]}});
  try {
    const change=await changeTodayCapacity(day,0);
    await change.undo();
    expect(rpc).toHaveBeenLastCalledWith('adaptive_facts_command',{p:expect.objectContaining({
      operation:present?'update':'delete',target:{id},expectedVersion:after.version,
      patch:present?{minutes:70,reason:'Earlier choice'}:{},
    })});
  } finally {random.mockRestore();}
});

it('stops a live Undo before any second write if the version changed elsewhere',async()=>{
  mode='live';
  read.mockResolvedValueOnce({data:{id,version:6,minutes:50}}).mockResolvedValueOnce({data:{id,version:8,minutes:50}});
  rpc.mockResolvedValueOnce({data:{status:'ok',changed:[{id,version:7}]}});
  const change=await changeTodayCapacity(day,120);
  await expect(change.undo()).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
});
