import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {handleMoneyWorker} from '../../../supabase/functions/money-engine/handler.ts';
import {openReaderDb} from './fixtures/reader.mjs';
// Node's built-in TypeScript support loads the real worker; only Deno's env bridge
// and the already mocked local PostgREST transport are supplied by this fixture.
globalThis.Deno={env:{get:key=>process.env[key],set:(key,value)=>{process.env[key]=value;}}};
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try {
  const owners=[];
  for(let i=0;i<26;i++) {
    const s=await f.student('daily-owner-'+i);owners.push(s.owner);
    const receipt=await f.as(s.owner,()=>f.value('select money_command($1::jsonb) value',[JSON.stringify({
      operationId:randomUUID(),schemaVersion:1,resource:'money_accounts',operation:'create',
      target:{id:randomUUID()},expectedVersion:0,
      patch:{label:'Synthetic bank',kind:'bank',openingOn:'2000-01-01',balanceMinor:10000},
    })]));
    assert.equal(receipt.status,'applied',JSON.stringify(receipt));
  }
  // Seed a normal pre-daily state: all initial command-triggered jobs completed yesterday.
  await f.q("update public.money_jobs set status='done',created_at=now()-interval '2 days',idempotency_key=idempotency_key||':old' where kind='forecast'");
  const work=['enqueue'];
  const secret='synthetic-local-worker-key-more-than-32-characters';
  Deno.env.set('MONEY_ENGINE_WORKER_SECRET',secret);
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY','synthetic-local-service-role');
  Deno.env.set('SUPABASE_URL','http://127.0.0.1:54321');
  const prior=globalThis.fetch;
  const bounds=[];
  globalThis.fetch=async(input,init)=>{
    const req=new Request(input,init);
    const address=new URL(req.url);
    assert.equal(address.origin,'http://127.0.0.1:54321');
    const name=address.pathname.split('/').at(-1),args=await req.json();
    if(name==='money_worker_kick'){
      assert.equal(args.p_action,'enqueue');
      work.push('enqueue');
      return Response.json(true);
    }
    if(name==='money_engine_claim')return Response.json(null);
    assert(['money_engine_enqueue_due','money_engine_close_origins','money_supply_level_enqueue_due'].includes(name));
    bounds.push(args.p_limit);
    const n=await f.as(null,()=>f.value('select public.'+name+'($1) value',[args.p_limit]),'service_role');
    return Response.json(n);
  };
  const admin=createClient('http://127.0.0.1:54321','synthetic-local-service-role',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  });
  let callbacks=0;
  const drainCallbacks=async()=>{
    let dispatched=0;
    while(work.length){
      work.shift();
      assert(++dispatched<=4,'daily work must converge');
      callbacks++;
      const reply=await handleMoneyWorker(new Request('http://127.0.0.1/worker?enqueue=daily',{
        method:'POST',headers:{'x-money-worker':secret},
      }),admin);
      assert.equal(reply.status,200,await reply.text());
    }
  };
  try{
    await drainCallbacks();
    const forecasts=await f.q("select distinct user_id from money_jobs where kind='forecast' and created_at>current_date");
    // No full forecast page remains. A full supply page alone still needs a continuation.
    for(const owner of owners){
      const item=await f.value("insert into supply_items(user_id,label,area,unit,reorder_at) values($1,'Synthetic paper','Desk','pack',1) returning id value",[owner]);
      await f.q("insert into supply_observations(user_id,item_id,quantity,observed_on,kind,level_state) values($1,$2,0,lemma_money.owner_day($1),'level','low')",[owner,item]);
    }
    await f.q("update money_jobs set status='done',created_at=now()-interval '2 days',idempotency_key=idempotency_key||':old' where kind='insights'");
    work.push('enqueue');
    await drainCallbacks();
    const supply=await f.q("select distinct user_id from money_jobs where kind='insights' and status='queued'");
    assert.deepEqual([forecasts.length,supply.length],[owners.length,owners.length],
      'forecast and supply-only work must continue until the last eligible owner');
    assert.ok(bounds.every(n=>n<=25),'each RPC batch remains bounded');
    console.log('PASS',owners.length,'forecast owners and',supply.length,'supply owners across',callbacks,'bounded callbacks');
  } finally {globalThis.fetch=prior;}
} finally {await f.db.close();}
