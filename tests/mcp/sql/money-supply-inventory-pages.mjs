import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';

// Native Node port of A-034: the production paging worker receives the real
// leased SQL RPCs directly, without the Deno-only HTTP/authentication adapter.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try {
  const {owner}=await f.student('supply-inventory');
  const item=async(label,level)=>{
    const id=randomUUID();
    const command=(operation,version,patch)=>f.as(owner,()=>f.value('select public.money_command($1) value',[{
      schemaVersion:1,operationId:randomUUID(),resource:'supply_items',operation,target:{id},expectedVersion:version,patch,
    }]));
    const receipt=await command('create',0,{label,area:'Desk',unit:'pack',quantity:'10',dailyRate:'1',reorderAt:'2'});
    assert.equal(receipt.status,'applied');
    if(level)assert.equal((await command('observe',1,{kind:'level',levelState:'low'})).status,'applied');
    return id;
  };
  for(let i=0;i<50;i++)await item('A counted '+i,false);
  const tracked=[];
  // Fifty-one crosses the engine's intentional per-store 50-estimate boundary.
  for(let i=0;i<51;i++)tracked.push(await item('Z tracked '+String(i).padStart(3,'0'),true));
  const snapshot=()=>f.as(owner,()=>f.value('select public.money_snapshot() value'));
  const visible=(await snapshot()).supplies;
  assert.equal(visible.length,101);
  assert(tracked.every(id=>visible.some(s=>s.id===id)),'all successful creates must resolve immediately');

  await f.q("update public.money_jobs set not_before=now()-interval '1 second' where user_id=$1 and idempotency_key='insights:'||lemma_money.watermark($1)",[owner]);
  const calls=[];
  const rpc=async(name,arg)=>{
    const keys={
      money_insights_claim:['p_lease_id'],money_match_learning_inputs:['p_job_id','p_lease_id','p_watermark'],
      money_supply_level_inputs:['p_job_id','p_lease_id'],money_supply_level_page:['p_job_id','p_lease_id','p_after'],
      money_supply_level_store:['p_job_id','p_lease_id','p_on','p_results'],
      money_insights_save:['p_job_id','p_lease_id','p_watermark','p_suggestions'],
    }[name];
    assert(keys,'unexpected RPC '+name);
    const vals=keys.map(key=>Array.isArray(arg[key])?JSON.stringify(arg[key]):arg[key]);
    const placeholders=keys.map((_,i)=>'$'+(i+1)).join(',');
    const data=await f.as(null,()=>f.value('select public.'+name+'('+placeholders+') value',vals),'service_role');
    if(name==='money_supply_level_inputs'||name==='money_supply_level_page')calls.push(data.length);
    if(name==='money_supply_level_store')assert(arg.p_results.length<=50);
    return {data,error:null};
  };
  const lease=randomUUID();
  const {data:input}=await rpc('money_insights_claim',{p_lease_id:lease});
  assert.equal(input?.owner,owner);
  const {data:learning}=await rpc('money_match_learning_inputs',{p_job_id:input.id,p_lease_id:lease,p_watermark:input.watermark});
  const [{moneyInsights},{refreshSupplyLevelEstimates}]=await Promise.all([
    import('../../../supabase/functions/money-engine/insights.ts'),
    import('../../../supabase/functions/money-engine/stock.ts'),
  ]);
  const suggestions=moneyInsights({...input,matchLearning:learning??undefined});
  assert.equal(await refreshSupplyLevelEstimates(rpc,input.id,lease),null,'production stock worker completes successfully');
  const {data:current}=await rpc('money_insights_save',{
    p_job_id:input.id,p_lease_id:lease,p_watermark:input.watermark,p_suggestions:suggestions,
  });
  assert.equal(current.status,'done');
  const estimated=await f.q('select item_id from public.money_supply_level_estimates where user_id=$1',[owner]);
  console.log({visible:visible.length,eligible:tracked.length,estimated:estimated.length,pages:calls});
  assert.deepEqual(new Set(estimated.map(s=>s.item_id)),new Set(tracked));
  assert(calls.length>=2&&calls.every(n=>n<=50),'process each applicable page within existing store bound');
} finally {await f.db.close();}
