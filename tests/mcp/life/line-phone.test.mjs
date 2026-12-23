import assert from 'node:assert/strict';
import test from 'node:test';
import {phoneSource,serveResearchControl} from '../../../supabase/functions/mcp/research.ts';
import {owner,client,device,authSession,session} from './cobrowse-fixture.mjs';

const caller={p_owner:owner,p_auth_session:authSession};
const signal=new AbortController().signal;
const origin='https://data.example.org', url=origin+'/annual';
const skip={op:'skip_site',run_id:session,origin};
const add={op:'add_source',run_id:session,url};
const post=async (body,reply,authority=caller)=>{
  const req=new Request('https://lemma.example.invalid/mcp/life?research=control',
    {method:'POST',body:JSON.stringify(body)});
  return serveResearchControl(req,{rpc:reply},async()=>authority);
};
const ok=data=>({data,error:null});

test('skip confirms only the same paused origin and run under a verified app login',async()=>{
  const calls=[];
  const reply=async(name,params)=>{
    calls.push({name,params});
    return ok({ok:true,state:'paused',run_id:session,origin});
  };
  assert.equal((await post(skip,reply,null)).status,401);
  for (const args of [{...skip,origin:url},{...skip,url},{...skip,p_owner:owner},
      {...skip,origin:'https://user:secret@data.example.org/'},{...add,excerpt:'outside'},
      {...add,url:'http://localhost/secret'},{...add,url:origin+'/checkout'}]) {
    assert.equal((await post(args,reply)).status,400);
  }
  assert.deepEqual(calls,[]);
  const response=await post(skip,reply);
  assert.deepEqual(await response.json(),{ok:true,run_id:session,state:'paused',origin});
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(calls,[{name:'life_phone_source',params:{...caller,p_run_id:session,
    p_operation:'skip_site',p_args:{origin}}}]);
  for(const result of [{ok:false,code:'stopped'},{ok:true,state:'running',origin,run_id:session},
      {ok:true,state:'paused',origin,run_id:device},{ok:true,state:'paused',origin:'other',run_id:session}]) {
    const r=await post(skip,async()=>ok(result));
    assert.equal(r.status,409);
    assert.deepEqual(await r.json(),{ok:false,code:'unavailable'});
  }
});

test('added sources use public-only reserve, redirect recheck and server read; no source body goes to phone',async()=>{
  const receipts=[], addresses=[];
  const redirected='https://archive.example.org/report';
  const db={rpc:async(name,p)=>{
    assert.equal(name,'life_phone_source');
    assert.equal(p.p_owner,owner);
    assert.equal(p.p_auth_session,authSession);
    assert.equal(p.p_run_id,session);
    assert.equal('run_id' in p.p_args,false);
    receipts.push([p.p_operation,p.p_args]);
    return p.p_operation==='add_source'?ok({ok:true,source:{...p.p_args}}):
      ok({ok:true,reservation:{id:client,url:p.p_args.url,deadline_at:new Date(Date.now()+30000).toISOString()}});
  }};
  const network={resolve:async()=>['93.184.216.34'],request:async target=>{
    addresses.push(target.protocol+'//'+target.servername+target.path);
    assert.equal(target.hostname,'93.184.216.34');
    assert.equal(target.method,'GET');
    return addresses.length===1?{status:301,location:redirected}:
      {status:200,mime:'text/html',body:'<html><title>Survey</title><body><main><p>Measurements were recorded once each spring.</p></main></body></html>'};
  }};
  const response=await phoneSource(db,caller,add,signal,network);
  assert.deepEqual(await response.json(),{ok:true,run_id:session,status:'read'});
  assert.deepEqual(addresses,[url,redirected]);
  assert.deepEqual(receipts[0],['reserve_source',{url}]);
  assert.ok(receipts.some(([op,p])=>op==='observe_source' && p.url===redirected));
  assert.equal(receipts.at(-1)[0],'add_source');
  assert.equal(receipts.at(-1)[1].reservation_id,client);
  assert.equal(receipts.at(-1)[1].excerpt,'Measurements were recorded once each spring.');
  const count=addresses.length;
  const stopped=await phoneSource({rpc:async()=>ok({ok:false,code:'stopped'})},caller,add,signal,network);
  assert.equal(stopped.status,409);
  assert.equal(addresses.length,count);
  const privateHost=await phoneSource(db,caller,{...add,url:origin+'/other'},signal,
    {...network,resolve:async()=>['127.0.0.1']});
  assert.equal(addresses.length,count);
  assert.equal((await privateHost.json()).status,'skipped');
})
