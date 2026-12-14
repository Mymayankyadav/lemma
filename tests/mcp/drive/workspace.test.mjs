import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {driveWorkspace} from '../../../supabase/functions/mcp/drive/workspace.ts';

const caller={owner:'90000000-0000-4000-8000-000000000001',client:'90000000-0000-4000-8000-000000000002',
  session:'90000000-0000-4000-8000-000000000003',expiresAt:Math.floor(Date.now()/1000)+60};
const task='task_ref_123', version='version_ref_1', signal=new AbortController().signal;
const input={name:'fixture.txt',sha256:createHash('sha256').update('hello').digest('hex'),size:5,mime:'text/plain',purpose:'derived'};
function fixture(role) {
  const calls=[], storageCalls=[];
  const db={async rpc(name,args){
    calls.push([name,args]);
    if(name==='drive_task_member') return {data:role?{kind:'participant',ref:'member_ref_1',task,role,
      display_name:'Fixture',state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()}:null,error:null};
    if(name==='drive_file_read') return {data:null,error:null};
    if(name==='drive_file_offer') return {data:{file:'file_ref_1',version,expires:new Date(Date.now()+60_000).toISOString(),
      path:'staging/task_ref_123/file_ref_1/version_ref_1'},error:null};
    throw new Error('Unexpected privileged operation '+name);
  }};
  const storage={from(bucket){
    assert.equal(bucket,'drive-workspace');
    return {async createSignedUploadUrl(path,options){storageCalls.push([path,options]);return {data:{signedUrl:'https://example.invalid/upload'},error:null};},
      async upload(){assert.fail('Agent must never write an admitted version');},
      async createSignedUrl(){assert.fail('No signed read outside the grant');},
      async download(){assert.fail('No storage download for this role');}};
  }};
  return {workspace:driveWorkspace(db,storage,caller,signal),calls,storageCalls};
}

test('every workspace operation refuses a non-member before storage',async()=>{
  const f=fixture(null);
  await assert.rejects(f.workspace.offer(task,input));
  await assert.rejects(f.workspace.admit(task,version));
  await assert.rejects(f.workspace.read(task,version));
  await assert.rejects(f.workspace.list(task));
  assert.equal(f.calls.length,4);
  assert.ok(f.calls.every(([name])=>name==='drive_task_member'));
  assert.equal(f.storageCalls.length,0);
});

test('worker cannot read another job file or admit an object; offer signs staging only',async()=>{
  const f=fixture('worker');
  await assert.rejects(f.workspace.read(task,version));
  await assert.rejects(f.workspace.admit(task,version));
  assert.equal(f.storageCalls.length,0);
  const offered=await f.workspace.offer(task,input);
  assert.equal(offered.version,version);
  assert.deepEqual(f.storageCalls,[['staging/task_ref_123/file_ref_1/version_ref_1',{upsert:false}]]);
  assert.equal(f.calls.some(([name])=>name==='drive_file_admit'),false);
  assert.equal(Object.hasOwn(offered,'path'),false);
});

test('manager hashes actual bytes and cannot overwrite the admitted path',async()=>{
  const uploaded=[], storageCalls=[];
  const stage='staging/task_ref_123/file_ref_1/version_ref_1';
  const object='admitted/task_ref_123/file_ref_1/version_ref_1';
  let actual='wrong';
  const candidate={staging_path:stage,object_path:object,sha256:input.sha256,size:5,mime:'text/plain'};
  const db={async rpc(name,args){
    if(name==='drive_task_member') return {data:{kind:'participant',ref:'manager_ref_1',task,role:'workspace',display_name:'Manager',
      state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()},error:null};
    if(name==='drive_file_admission_candidate') return {data:candidate,error:null};
    assert.equal(name,'drive_file_admit');assert.equal(args.p_hash,input.sha256);assert.equal(args.p_size,5);
    return {data:true,error:null};
  }};
  const storage={from(){return {
    async download(path){storageCalls.push(path);return {data:new Blob([actual],{type:'text/plain'}),error:null};},
    async upload(path,bytes,options){uploaded.push([path,await bytes.text(),options]);return {data:{},error:null};},
  };}};
  const manager=driveWorkspace(db,storage,caller,signal);
  await assert.rejects(manager.admit(task,version),/does not match/);
  assert.equal(uploaded.length,0);
  actual='hello';
  assert.deepEqual(await manager.admit(task,version),{version,admitted:true});
  assert.deepEqual(storageCalls,[stage,stage]);
  assert.deepEqual(uploaded,[[object,'hello',{upsert:false,contentType:'text/plain'}]]);
});
