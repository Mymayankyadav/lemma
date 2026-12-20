import assert from 'node:assert/strict';
import test from 'node:test';
import {securityRoute} from '../../../supabase/functions/mcp/drive/security-route.ts';

for(const reason of ['prohibited_destination','revoked_grant','raw_secrets','off_task_disclosure','untrusted_only']) {
  test('Deny wins before Owner and Elevated for '+reason,()=>{
    assert.deepEqual(securityRoute({[reason]:true,payment:true,owner_request:true}),{route:'deny',reason});
  });
}
for(const reason of ['payment','order','final_declaration','submission','human_check','unsupported_sign_in','unverifiable_effect']) {
  test('Owner alone handles '+reason,()=>{
    assert.deepEqual(securityRoute({[reason]:true,private_transfer:true}),{route:'owner_only',reason});
  });
}
for(const reason of ['private_transfer','combined_disclosure','untrusted_influence','conflicting_evidence','owner_request']){
  test('Elevated trigger '+reason,()=>{
    assert.deepEqual(securityRoute({[reason]:true}),{route:'elevated',reason});
  });
}
test('no policy trigger means Routine',()=>assert.deepEqual(securityRoute({}),{route:'routine'}));

test('a chat cannot turn a blocked operation into an invitation',async()=>{
  const {driveSecurity}=await import('../../../supabase/functions/mcp/drive/security-appointment.ts');
  const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:Math.floor(Date.now()/1000)+60};
  const task='task_1234',calls=[];
  const db={async rpc(name){
    calls.push(name);
    return {data:{kind:'participant',task,ref:'main_1234',state:'active',role:'main',display_name:'Main',
      host_capabilities:[],epoch:1,joined:new Date().toISOString()}};
  }};
  const service=driveSecurity(db,caller,new AbortController().signal);
  for(const trigger of ['payment','order','prohibited_destination','untrusted_only']) {
    await assert.rejects(service.request(task,{kind:'request_security',ref:'request_123',revision:1,digest:'d'.repeat(64),trigger}));
  }
  assert.deepEqual(calls,Array(4).fill('drive_task_member'));
  assert.equal(Object.hasOwn(service,'confirm'),false);
  assert.equal(Object.hasOwn(service,'release'),false);
});

test('admission uses only live classified device facts before any invitation',async()=>{
  const {driveSecurity}=await import('../../../supabase/functions/mcp/drive/security-appointment.ts');
  const {denyReasons,ownerReasons}=await import('../../../supabase/functions/mcp/drive/security-route.ts');
  const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:Math.floor(Date.now()/1000)+60};
  const task='task_fixture',request={kind:'request_security',ref:'request_123',revision:1,digest:'a'.repeat(64),trigger:'owner_request'};
  const nominations=[];
  let facts=null;
  const db={async rpc(name,args){
    if(name==='drive_task_member') return {data:{kind:'participant',task,ref:'main_fixture',state:'active',
      role:'main',display_name:'Main',host_capabilities:[],epoch:1,joined:new Date().toISOString()}};
    assert.deepEqual(args.p_request,request);
    if(name==='drive_security_policy') return {data:{policy_facts:facts}};
    assert.equal(name,'drive_security_nominate');
    nominations.push(args.p_request.ref);
    return {data:{ref:'nomination_fixture',epoch:1,state:'invited'}};
  }};
  const service=driveSecurity(db,caller,new AbortController().signal);
  for(const blocked of [null,undefined,{},['allow'],...[...denyReasons,...ownerReasons].map(reason=>[reason])]){
    facts=blocked;
    await assert.rejects(service.request(task,request));
  }
  facts=['prohibited_destination'];
  await assert.rejects(service.request(task,{...request,policy_facts:[]}));
  assert.deepEqual(nominations,[]);
  facts=[];
  assert.equal((await service.request(task,request)).state,'invited');
  assert.deepEqual(nominations,[request.ref]);
});

test('a classified Private transfer is server-derived and cannot be relabelled by the caller',async()=>{
  const {driveSecurity}=await import('../../../supabase/functions/mcp/drive/security-appointment.ts');
  const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:Math.floor(Date.now()/1000)+60};
  const task='task_fixture',request={kind:'request_security',ref:'request_123',revision:1,digest:'a'.repeat(64)};
  const nominations=[];
  let policy={policy_facts:[],derived_trigger:'private_transfer'};
  const db={async rpc(name,args){
    if(name==='drive_task_member')return {data:{kind:'participant',task,ref:'main_fixture',state:'active',
      role:'main',display_name:'Main',host_capabilities:[],epoch:1,joined:new Date().toISOString()}};
    if(name==='drive_security_policy')return {data:policy};
    assert.equal(name,'drive_security_nominate');
    nominations.push(args.p_request.trigger);
    return {data:{ref:'nomination_fixture',epoch:1,state:'invited'}};
  }};
  const service=driveSecurity(db,caller,new AbortController().signal);
  for(const trigger of ['combined_disclosure','untrusted_influence','conflicting_evidence','owner_request','private_transfer'])
    assert.equal((await service.request(task,{...request,trigger})).state,'invited');
  assert.deepEqual(nominations,Array(5).fill('private_transfer'));
  for(const policy_facts of [['payment'],['raw_secrets'],['untrusted_only','payment']]){
    policy={policy_facts,derived_trigger:'private_transfer'};
    await assert.rejects(service.request(task,{...request,trigger:'private_transfer'}));
  }
  policy={policy_facts:[],derived_trigger:null};
  await assert.rejects(service.request(task,{...request,trigger:'private_transfer'}));
  assert.equal(nominations.length,5);
});

test('only registered Main may claim an Owner request and every participant can raise evidence concerns',async()=>{
  const {driveSecurity}=await import('../../../supabase/functions/mcp/drive/security-appointment.ts');
  const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:Math.floor(Date.now()/1000)+60};
  const task='task_fixture',request={kind:'request_security',ref:'request_123',revision:1,digest:'a'.repeat(64)};
  for(const role of ['main','worker','reviewer','workspace','security']){
    const calls=[];
    const service=driveSecurity({async rpc(name,args){
      calls.push(name);
      assert.equal(args.p_client,caller.client);
      if(name==='drive_task_member')return {data:{kind:'participant',task,ref:'actor_1234',state:'active',
        role,display_name:'Role',host_capabilities:[],epoch:1,joined:new Date().toISOString()}};
      if(name==='drive_security_policy')return {data:{policy_facts:[]}};
      assert.equal(name,'drive_security_nominate');
      return {data:{ref:'nomination_fixture',epoch:1,state:'invited'}};
    }},caller,new AbortController().signal);
    for(const trigger of ['owner_request','combined_disclosure','untrusted_influence','conflicting_evidence']){
      calls.length=0;
      const response=service.request(task,{...request,trigger});
      if(role==='security' || trigger==='owner_request' && role!=='main'){
        await assert.rejects(response);
        assert.deepEqual(calls,['drive_task_member']);
      }else{
        assert.equal((await response).state,'invited');
        assert.deepEqual(calls,['drive_task_member','drive_security_policy','drive_security_nominate']);
      }
    }
  }
});
