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
