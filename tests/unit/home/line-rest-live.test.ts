import {expect,it,vi} from 'vitest';
import {performTodayLimit} from '../../../src/features/home/line/restDay';
import {createLiveDayPlanApi} from '../../../src/data/day-plans/live';
import {setDayPlanApiForTests} from '../../../src/data/day-plans';

const day='2026-12-24',zone='UTC',id='11111111-1111-4111-8111-111111111111';
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live',getDemoProfile:()=>null}));
vi.mock('../../../src/features/planner/readTasks',()=>({readTasks:async()=>[]}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({listCalendarBlocks:async()=>[]})}));

const rpc=vi.fn();
let header:Record<string,unknown>|null=null,capacity:Record<string,unknown>|null=null;
function from(table:string){
  const q={
    select:()=>q,gte:()=>q,lte:()=>q,in:()=>q,order:()=>q,eq:()=>q,
    get count(){return header?1:0;},
    range:async()=>({data:header?[header]:[]}),
    maybeSingle:async()=>({data:table==='day_plans'?header:capacity}),
  };
  return q;
}
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({
  from,rpc,auth:{getUser:async()=>({data:{user:{id:'owner'}}})},
})}));

it('creates a missing live plan, reverses its capacity, then undoes the exact creation through the journal',async()=>{
  setDayPlanApiForTests(createLiveDayPlanApi());
  rpc.mockImplementation(async(name,{p,p_user,p_no})=>{
    if(name==='day_plans_command'){
      expect(p.operation).toBe('create');
      expect(p.patch.ritual).toEqual({restDay:true,v7RitualOnly:true});
      header={id,plan_date:day,time_zone:zone,intention:'',capacity_minutes:0,availability:{sources:[]},
        status:'draft',closed_at:null,tomorrow_first_task_id:null,ritual:{restDay:true,v7RitualOnly:true},version:1,
        created_at:'2026-12-24T09:00:00Z',updated_at:'2026-12-24T09:10:00Z'};
      return {data:{status:'ok',actionNo:22,changed:[{resource:'day_plans',id,version:1}]}};
    }
    if(name==='adaptive_facts_command'){
      const created=p.operation==='create';
      if(!created)expect(p).toMatchObject({operation:'delete',target:{id:capacity!.id},expectedVersion:1});
      capacity=created?{id:p.target.id,minutes:0,version:1}:null;
      return {data:{status:'ok',changed:[{id:p.target.id,version:created?1:2}]}};
    }
    expect(name).toBe('undo_action');
    expect([p_user,p_no]).toEqual(['owner',22]);
    expect(capacity).toBeNull();
    header=null;
    return {data:true};
  });
  try {
    const applied=await performTodayLimit(0,{clock:day+'T12:30:00Z',zone});
    expect(header).toMatchObject({ritual:{restDay:true,v7RitualOnly:true}});
    await applied.undo();
    expect(header).toBeNull();
    expect(rpc.mock.calls.map(call=>call[0])).toEqual(['day_plans_command','adaptive_facts_command','adaptive_facts_command','undo_action']);
  } finally {setDayPlanApiForTests(null);}
});
