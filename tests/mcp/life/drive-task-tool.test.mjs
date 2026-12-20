import {checkPhoneWithdrawal,guardedOperation,transitionAt} from './drive-context-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {driveTask} from '../../../supabase/functions/mcp/drive/tool-task.ts';
import {validDriveInput} from '../../../supabase/functions/mcp/drive/inputs.ts';
const owner=crypto.randomUUID(),client=crypto.randomUUID(),session=crypto.randomUUID();
const caller={owner,client,session,expiresAt:2_000_000_000},signal=new AbortController().signal,key=crypto.randomUUID();
const base={task_ref:'task_00001',generation:3};
const fixture=(role='main',blocked=false)=>{
  const calls=[],member={kind:'participant',ref:'actor_00001',task:base.task_ref,role,display_name:'Writer',
    host_capabilities:[],state:'active',epoch:2,joined:'2026-12-12T00:00:00Z'};
  return {calls,async rpc(name,args){
    [name,args]=guardedOperation(name,args,caller,member);
    calls.push({name,args});
    if(name==='drive_chat_create')return {data:{role:'main',task_ref:base.task_ref,generation:0}};
    if(name==='drive_chat_join')return {data:!blocked};
    if(name==='drive_security_join')return {data:blocked?null:{ref:'reserved_id',state:'reserved'}};
    if(name==='drive_task_member')return {data:blocked===true||blocked==='stop'?null:
      blocked==='revoked'?{...member,state:'revoked'}:member};
    if(name==='drive_chat_context')return {data:{...member,generation:blocked==='old'?4:3,public_brief:'A public brief',
      state:'active',pending_classifications:[{ref:'private_ref'}],phone:blocked!=='old-phone',tab:{ref:'t1',profile:'private'}}};
    if(name==='drive_task_events_read')return {data:[]};
    if(name==='drive_task_event_post' && args.p_body.kind==='ask_owner'){
      const {tab_ref,...body}=args.p_body;
      assert.equal(tab_ref??null,args.p_tab);
      return {data:{sequence:5,kind:'question',body:{...body,kind:'question'},task:base.task_ref,
        from:member.ref,to:['owner'],profile:args.p_profile,transient:args.p_profile==='private'}};
    }
    if(name==='drive_task_event_post')return {data:{sequence:5,kind:args.p_body.kind,body:args.p_body,task:base.task_ref,
      from:member.ref,to:[],profile:args.p_profile,transient:args.p_profile==='private'}};
    if(name==='drive_chat_request_worker')return {data:true};
    if(name==='drive_security_policy')return {data:{policy_facts:blocked==='owner-only'?['policy_unknown']:[]}};
    if(name==='drive_security_nominate')return {data:{ref:'security_001',state:'held'}};
    assert.fail('unexpected RPC '+name);
  }};
};
const run=(db,args)=>driveTask(db,caller,key,args,signal);
const calls=[
  {op:'status'}, {op:'events',after:2},{op:'say',text:'Please compare.',mentions:['Writer']},
  {op:'ask_owner',question:'Continue?',choices:[{id:'yes',label:'Continue'}],allow_text:true,expires_in:300},
  {op:'report',provider:'Chat',claim:'The fee is waived.',source:'https://example.org/path?q=private',observed:'2026-12-14'},
  {op:'request_worker',role:'worker',inputs:['file_00001'],output:'derived'},
  {op:'request_security',ref:'request_01',revision:1,digest:'a'.repeat(64),trigger:'owner_request'},
];
test('create needs no phone and both invitation forms return only pending',async()=>{
  const db=fixture();
  assert.deepEqual(await run(db,{op:'create',goal:'Compare fees',public_brief:'Find a fee waiver.'}),
    {value:{role:'main',task_ref:base.task_ref,generation:0}});
  assert.deepEqual(db.calls.map(c=>c.name),['drive_chat_create']);
  for(const input of [{op:'join',task_ref:base.task_ref,invitation:'invitation_01',display_name:'Writer'},
    {op:'join_security',task_ref:base.task_ref,ref:'d'.repeat(64)}]) {
    assert.deepEqual(await run(db,input),{value:{status:'pending'}});
    assert.deepEqual(await run(fixture('worker',true),input),{code:'denied'});
  }
});
test('membership and generation precede each participant operation including hidden owner-only calls',async()=>{
  for(const input of [...calls,{op:'appointment_status'}])for(const blocked of [true,'revoked','stop','old']) {
    const db=fixture('worker',blocked);
    assert.deepEqual(await run(db,{...input,...base}),{code:'denied'});
    assert.equal(db.calls[0].name,'drive_task_member');
    assert.ok(db.calls.every(c=>['drive_task_member','drive_chat_context'].includes(c.name)));
  }
  assert.deepEqual(await run(fixture(),{op:'appointment_status',...base}),{code:'denied'});
  assert.deepEqual(await run(fixture('main','owner-only'),{...base,...calls[6]}),{code:'denied'});
});
test('task ops follow their verified roles, questions are bounded and reports are marked untrusted',async()=>{
  for(const role of ['worker','main','reviewer','workspace','security'])for(const input of calls){
    const db=fixture(role);
    const result=await run(db,{...base,...input});
    const allowed=role!=='security' && (input.op!=='request_worker'||role==='main') &&
      (input.op!=='request_security'||role==='main');
    assert.equal('value' in result,allowed,role+' '+input.op);
    if(!allowed)continue;
    if(input.op==='report') {
      assert.equal(result.value.event.body.trust,'reported_by_chat');
      assert.equal(result.value.event.body.source,'https://example.org/path');
    }
    if(input.op==='ask_owner'){
      const wire=db.calls.find(c=>c.name==='drive_task_event_post').args.p_body;
      assert.equal(wire.kind,'ask_owner');
      assert.equal(wire.id,result.value.event.body.id);
      assert.deepEqual(result.value.event.to,['owner']);
    }
    if(input.op==='status')assert.ok(!('pending_classifications' in result.value));
    if(input.op==='request_worker')assert.deepEqual(result.value,{status:'pending'});
  }
  for(const extra of [{question:'x'.repeat(201)},{expires_in:1801},{choices:Array(4).fill({id:'y',label:'Yes'})}])
    assert.equal(validDriveInput('drive_task',{...base,...calls[3],...extra}),false);
  const db=fixture();
  assert.equal((await run(db,{...base,...calls[2],tab_ref:'t1'})).value.event.transient,true);
  assert.equal(validDriveInput('drive_task',{...base,...calls[2],profile:'personal'}),false);
  for(const input of [calls[3],calls[5],calls[6]])assert.match((await run(fixture('main','old-phone'),
    {...base,...input})).details.update_hint,/needs an update/);
});
test('Security nomination reports withdrawal after policy lookup and before acceptance',async()=>{
  await checkPhoneWithdrawal(()=>fixture(),'drive_security_nominate',
    (db,signal)=>driveTask(db,caller,key,{...base,...calls[6]},signal));
});
test('catalogue and calls recheck driveTasks and all flag combinations fit the existing page budget',async()=>{
  const resource='https://example.invalid/mcp/life',issuer='https://example.invalid/auth/v1';
  let enabled=false,v3=false,called=0;
  const profile={enabled:true,resource,issuer,registered:async()=>true,browserV3Enabled:async()=>v3,
    aiIntakeEnabled:async()=>true,researchEnabled:async()=>true,
    verify:async()=>({sub:owner,client_id:client,session_id:session,exp:caller.expiresAt,
      aud:'authenticated',role:'authenticated',is_anonymous:false,iss:issuer}),
    admit:async(_caller,_key,_op,valid)=>valid?'allowed':'invalid_arguments',recordDenial:async()=>true,
    call:async()=>{called++;return {value:{}};}};
  const request=async(method,params)=>{
    const response=await serveLife(new Request(resource,{method:'POST',
      headers:{Authorization:'Bearer fixture.example.token','Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),profile);
    const raw=await response.text();
    assert.equal(response.status,200,raw.slice(0,160));assert.ok(Buffer.byteLength(raw)<=8000);
    return JSON.parse(raw);
  };
  const list=async()=>{
    const tools=[];
    let cursor;
    do {
      const {result}=await request('tools/list',{cursor});
      tools.push(...result.tools);
      cursor=result.nextCursor;
      assert.ok(tools.length<20);
    }while(cursor);
    return tools;
  };
  const before=await list();
  profile.driveTasksEnabled=async()=>enabled;
  assert.deepEqual(await list(),before);
  for(const name of ['drive_task','drive_workspace','drive_review'])
    assert.ok((await request('tools/call',{name,arguments:{}})).error);
  assert.equal(called,0);
  enabled=true;
  for(v3 of [false,true]) {
    const names=(await list()).map(t=>t.name);
    for(const name of ['drive_task','drive_workspace','drive_review','ai_intake','research','browser_read'])
      assert.equal(names.filter(n=>n===name).length,1,name);
  }
  assert.ok((await request('tools/call',{name:'drive_task',arguments:{op:'status',...base}})).result);
  assert.equal(called,1);
  enabled=false;
  assert.ok((await request('tools/list',{cursor:'drive-task'})).error);
});
test('generation and epoch changes after context prevent task-wide events and Security requests',async()=>{
  for(const field of ['p_generation','p_epoch'])for(const [operation,input] of [
    ['drive_task_events_read',calls[1]],['drive_task_event_post',calls[2]],['drive_task_event_post',calls[3]],
    ['drive_task_event_post',calls[4]],['drive_chat_request_worker',calls[5]],['drive_security_policy',calls[6]],['drive_security_nominate',calls[6]],
  ]){
    const db=fixture(),changed=transitionAt(db,operation,field);
    assert.deepEqual(await run(db,{...base,...input}),{code:'denied'});
    changed();
    assert.ok(!db.calls.some(call=>call.name===operation));
  }
});
test('Security admission reports pending only for a verified reservation',async()=>{
  const input={op:'join_security',task_ref:base.task_ref,ref:'d'.repeat(64)};
  for(const data of [{ref:'reserved_id',state:'active'},{ref:'bad',state:'reserved'},{state:'reserved'},{}]){
    const db={async rpc(name){assert.equal(name,'drive_security_join');return {data}}};
    assert.deepEqual(await run(db,input),{code:'denied'});
  }
});
test('the advertised review schema and handler reject a second clarification',async()=>{
  const {driveTools}=await import('../../../supabase/functions/mcp/drive/inputs.ts');
  const {matchesInput}=await import('../../../supabase/functions/mcp/life-schema.ts');
  const input={op:'assess',...base,ref:'case_ref_01',assessment:'need_fact',fact:'scope',revision:1};
  for(const [args,ok] of [[input,true],[{...input,revision:2},false],
    [{...input,assessment:'no_objection'},false],[{...input,assessment:'concern',fact:undefined},false],
    [{op:'assess',...base,ref:input.ref,assessment:'no_objection',revision:2},true]]) {
    assert.equal(matchesInput(driveTools.drive_review.inputSchema,args),ok);
    assert.equal(validDriveInput('drive_review',args),ok);
  }
});

test('only Main speaks for the Owner, while each ordinary participant may request an evidence review',async()=>{
  for(const role of ['main','reviewer','workspace','worker','security']){
    for(const trigger of ['combined_disclosure','untrusted_influence','conflicting_evidence','owner_request']){
      const db=fixture(role);
      const result=await run(db,{...base,...calls[6],trigger});
      const allowed=role!=='security' && (trigger!=='owner_request'||role==='main');
      if(allowed){
        assert.equal(result.value.ref,'security_001');
        assert.equal(db.calls.at(-1).name,'drive_security_nominate');
        assert.equal(db.calls.at(-1).args.p_request.trigger,trigger);
      }else{
        assert.deepEqual(result,{code:'denied'});
        assert.ok(db.calls.every(c=>['drive_task_member','drive_chat_context'].includes(c.name)));
      }
    }
  }
});
