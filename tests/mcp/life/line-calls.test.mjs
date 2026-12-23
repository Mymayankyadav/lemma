import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {exchangeLine,withLineTurn} from '../../../supabase/functions/mcp/line-session.ts';
import {serveWake} from '../../../supabase/functions/line-wake/handler.ts';
import views from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import {owner,client,authSession,session} from './cobrowse-fixture.mjs';

const caller={owner,client,session:authSession,expiresAt:Math.floor(Date.now()/1000)+3600};
const signal=new AbortController().signal;
function standIn(place,details={}) {
  const calls=[],events=[];
  let busy=null;
  const db={rpc:async(name,request)=>{
    assert.equal(name,'life_line_turn');
    assert.equal(request.p_auth_session,authSession);
    assert.equal(request.p_owner,owner);
    assert.equal('place' in request,false);
    events.push(request);
    if(request.p_finish){
      assert.equal(busy,request.p_request_key);
      busy=null;
      return {data:{status:'finished'}};
    }
    if (busy) return {data:{status:'refused'}};
    busy=request.p_request_key;
    return {data:{status:'taken',place,...details}};
  }};
  const turn=(name,args,run=async()=>{calls.push({name,args});return {value:{allowed:true}};})=>
    withLineTurn(db,caller,randomUUID(),name,args,signal,run);
  return {db,turn,calls,events};
}
const refused={code:'refused',details:{reason:'not from here'}};
const ok={value:{allowed:true}};
test('aLineFromAPageCannotDrive',async()=>{
  const {turn,calls}=standIn('web',{session});
  assert.deepEqual(await turn('browser_read',{op:'snapshot',session}),ok);
  for(const step of views.valid.slice(0,2)) assert.deepEqual(await turn('browser_act',{session,steps:[step]}),ok);
  for(const step of [{click:'e1'},{type:'e1',text:'hello'},{navigate:'e2'},{kind:'back'},{scroll:'up'}]) {
    assert.deepEqual(await turn('browser_act',{session,steps:[step]}),refused);
    assert.deepEqual(await turn('browser_act',{session,steps:[views.valid[0],step]}),refused);
  }
  assert.equal(calls.length,3);
});
test('aLineFromTheTutorCannotReadAPage',async()=>{
  const {turn,calls}=standIn('tutor',{session});
  for(const name of ['browser_read','browser_act','browser_request_site','drive_workspace','lookup','life_get']) {
    assert.deepEqual(await turn(name,{op:'snapshot',session}),refused);
  }
  assert.deepEqual(calls,[]);
});
test('aLineFromTheBarOnlyPlans',async()=>{
  const {turn}=standIn('today');
  assert.deepEqual(await turn('life_get',{}),ok);
  for(const tool of ['browser_read','browser_act','drive_workspace','propose','workflow.claim','widget.propose']) {
    assert.deepEqual(await turn(tool,{session}),refused);
  }
  const db={rpc:async(name,args)=>{
    assert.equal(name,'life_line_exchange');
    assert.deepEqual(args.p_reply,{text:'Two steps',steps:['Read','Review']});
    return {data:{status:'answered'}};
  }};
  assert.deepEqual(await exchangeLine(db,caller,randomUUID(),{op:'reply',call_id:session,message_id:randomUUID(),
    text:'Two steps',steps:['Read','Review']},signal),{value:{status:'answered'}});
  assert.deepEqual(await standIn('widget').turn('widget.propose',{}),ok);
  assert.deepEqual(await standIn('routine').turn('workflow.claim',{}),refused);
});
test('everyDriveNeedsItsOwnStart',async()=>{
  const command={session,steps:[{click:'e1'}]};
  assert.deepEqual(await standIn('task').turn('browser_act',command),refused);
  const active=standIn('task',{session,task_ref:'task_one'});
  assert.deepEqual(await active.turn('browser_act',command),ok);
  assert.deepEqual(await active.turn('drive_workspace',{task_ref:'task_one'}),ok);
  assert.deepEqual(await active.turn('drive_workspace',{task_ref:'task_two'}),refused);
  assert.deepEqual(await active.turn('browser_act',{...command,session:randomUUID()}),refused);
  assert.deepEqual(await standIn('life',{session}).turn('browser_act',command),refused);
});
test('oneThingAtATime',async()=>{
  const {turn,events}=standIn('task',{session});
  const wait=Promise.withResolvers();
  const step=turn('browser_act',{session,steps:[{click:'e1'}]},()=>wait.promise);
  await Promise.resolve();
  assert.deepEqual(await turn('browser_read',{session,op:'snapshot'}),refused);
  wait.resolve(ok);
  assert.deepEqual(await step,ok);
  assert.equal(events[0].p_request_key,events[2].p_request_key);
  assert.deepEqual(await turn('browser_read',{session,op:'snapshot'}),ok);
});
test('itSeesAPageOnlyWhenHeSends',async()=>{
  const read={session,op:'snapshot'};
  assert.deepEqual(await standIn('web').turn('browser_read',read),refused);
  const {turn}=standIn('web',{session,captures:['visible']});
  assert.deepEqual(await turn('browser_read',{op:'capture',capture_id:'visible'}),ok);
  assert.deepEqual(await turn('browser_read',{op:'capture',capture_id:'other'}),refused);
  for(const op of ['captures','history','tabs','screenshot','turn','attach'])
    assert.deepEqual(await turn('browser_read',{op,session}),refused);
});
test('noCallWithoutAChoice',async()=>{
  let now=0,count=0;
  const db={rpc:async(name,args)=>{
    assert.equal(name,'life_line_exchange');
    assert.equal(args.p_op,'listen');
    assert.equal(args.p_poll,count++>0);
    return {data:{status:'listening'}};
  }};
  const idle=await exchangeLine(db,caller,randomUUID(),{op:'listen',wait_sec:25},signal,
    {now:()=>now,wait:async ms=>{now+=ms;}});
  assert.equal(now,25000);
  assert.equal(count,26);
  assert.equal(idle.value.status,'listening');
  let posts=0;
  const request=new Request('https://example.invalid/line-wake',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({op:'fire',call_id:session})});
  const response=await serveWake(request,{owner:async()=>({p_owner:owner,p_auth_session:authSession}),
    wrappingKey:()=>btoa('0'.repeat(32)),command:async()=>({status:'unavailable'}),post:async()=>{posts++;}});
  assert.equal((await response.json()).status,'unavailable');
  assert.equal(posts,0);
});
test('aPrivatePageKeepsItsOwnCode',async()=>{
  for(const place of ['private','web']){
    const {turn}=standIn(place,{session});
    assert.deepEqual(await turn('private_companion_read',{session}),refused);
    assert.deepEqual(await turn('browser_read',{session,op:'turn',code:'ABC-123'}),refused);
    assert.deepEqual(await turn('browser_act',{session,steps:[{...views.valid[0],private:true}]}),refused);
  }
});
test('theServerDecidesThePlace',async()=>{
  const {db,turn}=standIn('web',{session});
  assert.deepEqual(await turn('browser_act',{session,steps:[{click:'e1'}],place:'task'}),refused);
  const issuer='https://example.invalid/auth/v1',resource='https://example.invalid/mcp/life',version='2026-07-28';
  let dispatched=false;
  const profile={
    enabled:true,issuer,resource,registered:async()=>true,lineEnabled:async()=>true,driveTasksEnabled:async()=>true,
    verify:async()=>({sub:owner,client_id:client,session_id:authSession,iss:issuer,role:'authenticated',
      aud:'authenticated',is_anonymous:false,exp:caller.expiresAt}),
    admit:async(_caller,_key,_audit,valid)=>valid?'allowed':'invalid_arguments',
    call:async()=>{dispatched=true;return ok;},lineTurn:(...args)=>withLineTurn(db,...args),
  };
  async function invoke(name,args){
    const response=await serveLife(new Request(resource,{method:'POST',headers:{
      Authorization:'Bearer a.b.c','Content-Type':'application/json','MCP-Protocol-Version':version,
      'Mcp-Method':'tools/call','Mcp-Name':name,
    },body:JSON.stringify({jsonrpc:'2.0',id:session,method:'tools/call',params:{name,arguments:args,_meta:{
      'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientCapabilities':{},
    }}})}),profile);
    return JSON.parse((await response.json()).result.content[0].text);
  }
  assert.equal((await invoke('browser_act',{session,steps:[{click:'e1'}]})).message,'not from here');
  assert.equal((await invoke('line',{op:'join',call_id:session,place:'task'})).code,'invalid_arguments');
  assert.equal((await invoke('line',{op:'fire',call_id:session})).code,'invalid_arguments');
  assert.equal(dispatched,false);
  assert.equal((await invoke('line',{op:'join',call_id:session})).allowed,true);
});
