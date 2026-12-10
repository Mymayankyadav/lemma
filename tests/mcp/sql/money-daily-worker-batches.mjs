import assert from 'node:assert/strict';
import {handleMoneyWorker} from '../../../supabase/functions/money-engine/handler.ts';

const secret='synthetic-local-worker-key-more-than-32-characters';
const env=new Map([
  ['MONEY_ENGINE_WORKER_SECRET',secret],
  ['SUPABASE_SERVICE_ROLE_KEY','synthetic-local-service-role'],
  ['SUPABASE_URL','http://127.0.0.1:54321'],
]);
globalThis.Deno={env:{get:key=>env.get(key)}};

function harness({forecast=0,supply=0,origins=0,kick=true,error=null}={}) {
  const remaining={forecast,supply,origins};
  const processed={forecast:0,supply:0,origins:0};
  const calls=[];
  const pending=[];
  const admin={rpc:async(name,args={})=>{
    calls.push({name,args});
    if(name===error)return {data:null,error:{message:'synthetic RPC failure'}};
    if(name==='money_worker_kick'){
      if(kick)pending.push(args.p_action);
      return {data:kick,error:null};
    }
    if(name==='money_engine_claim')return {data:null,error:null};
    const kind={
      money_engine_enqueue_due:'forecast',
      money_supply_level_enqueue_due:'supply',
      money_engine_close_origins:'origins',
    }[name];
    assert.ok(kind,'only scheduled RPCs are called');
    assert.equal(args.p_limit,kind==='origins'?20:25,'each RPC keeps its released batch limit');
    const count=Math.min(remaining[kind],args.p_limit);
    remaining[kind]-=count;
    processed[kind]+=count;
    return {data:count,error:null};
  }};
  const run=action=>handleMoneyWorker(new Request('http://127.0.0.1/worker'+
    (action==='close'?'?action=close':'?enqueue=daily'),{
    method:'POST',headers:{'x-money-worker':secret},
  }),admin);
  const drain=async(action='enqueue')=>{
    pending.push(action);
    let callbacks=0;
    while(pending.length){
      assert.ok(++callbacks<=5,'bounded continuations converge');
      const reply=await run(pending.shift());
      assert.equal(reply.status,200,await reply.text());
    }
    return callbacks;
  };
  return {admin,remaining,processed,calls,pending,run,drain};
}

for(const input of [
  {forecast:26},{supply:26},{forecast:26,supply:26,origins:21},
  {forecast:25},{supply:25},{origins:20},
]) {
  const f=harness(input);
  assert.equal(await f.drain(),2,'a saturated page schedules exactly one continuation');
  assert.deepEqual(f.remaining,{forecast:0,supply:0,origins:0});
  assert.equal(f.calls.filter(c=>c.name==='money_worker_kick').length,1);
  assert.equal(f.calls.find(c=>c.name==='money_worker_kick').args.p_action,'enqueue');
}
const short=harness({forecast:24,supply:24,origins:19});
assert.equal(await short.drain(),1);
assert.equal(short.calls.some(c=>c.name==='money_worker_kick'),false);

const close=harness({origins:21});
assert.equal(await close.drain('close'),2);
assert.equal(close.processed.origins,21);
assert.equal(close.calls.find(c=>c.name==='money_worker_kick').args.p_action,'close');
assert.ok(close.calls.every(c=>['money_engine_close_origins','money_worker_kick'].includes(c.name)));

for(const action of ['enqueue','close']){
  for(const failure of [{kick:false},{error:'money_worker_kick'}]){
    const f=harness({...failure,forecast:25,origins:20});
    const reply=await f.run(action);
    assert.equal(reply.status,503,'a missing durable continuation is reported as failure');
    assert.deepEqual(await reply.json(),{error:action==='close'?
      'calibration_continuation_unavailable':'daily_continuation_unavailable'});
    assert.equal(f.calls.some(c=>c.name==='money_engine_claim'),false);
  }
}
for(const [rpc,expected] of [
  ['money_engine_close_origins','calibration_unavailable'],
  ['money_engine_enqueue_due','queue_unavailable'],
  ['money_supply_level_enqueue_due','stock_queue_unavailable'],
]){
  const f=harness({error:rpc});
  const reply=await f.run('enqueue');
  assert.equal(reply.status,503);
  assert.deepEqual(await reply.json(),{error:expected});
  assert.equal(f.calls.some(c=>c.name==='money_worker_kick'),false);
}
const denied=harness({forecast:26});
const reply=await handleMoneyWorker(new Request('http://127.0.0.1/worker?enqueue=daily',{
  method:'POST',headers:{'x-money-worker':'incorrect-synthetic-key'},
}),denied.admin);
assert.equal(reply.status,401);
assert.equal(denied.calls.length,0,'authorization precedes even an injected RPC transport');
console.log('PASS real worker: forecast/supply/calibration continuation, convergence, RPC bounds, dispatch failures and authorization');
