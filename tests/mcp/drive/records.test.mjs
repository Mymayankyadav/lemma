import test from 'node:test';
import assert from 'node:assert/strict';
import {driveRecords} from '../../../supabase/functions/mcp/drive/records.ts';
import {isDriveRef} from '../../../supabase/functions/mcp/drive/refs.ts';

const caller = {owner:'90000000-0000-4000-8000-000000000001',client:'90000000-0000-4000-8000-000000000002',
  session:'90000000-0000-4000-8000-000000000003',expiresAt:Math.floor(Date.now()/1000)+60};
const task='task_ref_123', signal=new AbortController().signal;

test('non-members cannot use task functions; only atomic reservation is available before membership', async()=>{
  const calls=[];
  const db={async rpc(name,args){calls.push([name,args]);return {data:null,error:null};}};
  const records=driveRecords(db,caller,signal);
  await assert.rejects(records.member(task));
  await assert.rejects(records.invite(task,{role:'worker',inputs:[],output:'derived',reportsTo:null}));
  await assert.rejects(records.sessionStart(task,'browser_ref_1'));
  await assert.rejects(records.sessionEnd(task,'Ended'));
  await assert.rejects(records.join(task,'invalid_invitation','Worker',[]));
  assert.deepEqual(calls.map(([name])=>name),['drive_task_member','drive_task_member','drive_task_member','drive_task_member','drive_task_join']);
  assert.equal(Object.hasOwn(records,'stop'),false);
  assert.equal(Object.hasOwn(records,'confirm'),false);
  assert.equal(Object.hasOwn(records,'revoke'),false);
  assert.equal(Object.hasOwn(records,'create'),false);
  for(const [,args] of calls) assert.equal(args.p_owner,caller.owner);
});

test('worker cannot use main functions; membership receipt cannot expose internal ids',async()=>{
  const db={async rpc(name){
    assert.equal(name,'drive_task_member');
    return {data:{kind:'participant',ref:'worker_ref_1',task,role:'worker',display_name:'Worker',state:'active',
      host_capabilities:[],epoch:1,joined:new Date().toISOString(),id:caller.client,principal:caller.client},error:null};
  }};
  const records=driveRecords(db,caller,signal);
  const member=await records.member(task);
  assert.equal(member.role,'worker');
  assert.equal(Object.hasOwn(member,'id'),false);
  assert.equal(Object.hasOwn(member,'principal'),false);
  await assert.rejects(records.invite(task,{role:'reviewer',inputs:[],output:null,reportsTo:null}));
  await assert.rejects(records.sessionStart(task,'browser_ref_1'));
  await assert.rejects(records.sessionEnd(task,'Ended'));
});

test('opaque references use the exact bounds and character class',()=>{
  for(const value of ['abcdefgh','a-b_C123','x'.repeat(96)]) assert.equal(isDriveRef(value),true);
  for(const value of ['short','x'.repeat(97),'abc defgh','abc/defgh',null,42]) assert.equal(isDriveRef(value),false);
});
