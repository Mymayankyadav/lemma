import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {driveWorkspace} from '../../../supabase/functions/mcp/drive/workspace.ts';
import {acceptWorkspaceUpload,mintWorkspaceUpload} from '../../../supabase/functions/mcp/drive/workspace-upload.ts';

const caller={owner:'90000000-0000-4000-8000-000000000001',client:'90000000-0000-4000-8000-000000000002',
  session:'90000000-0000-4000-8000-000000000003',expiresAt:Math.floor(Date.now()/1000)+60};
const task='task_ref_123', version='version_ref_1', signal=new AbortController().signal;
const uploadConfig={baseUrl:'https://example.invalid',secret:'fixture-only-secret-not-used-in-production'};
const stage='staging/task_ref_123/file_ref_1/version_ref_1';
const input={name:'fixture.txt',sha256:createHash('sha256').update('hello').digest('hex'),size:5,mime:'text/plain',purpose:'derived'};
function fixture(role) {
  const calls=[], storageCalls=[];
  const expiry=new Date(Date.now()+60_000).toISOString();
  const target={path:stage,expires:expiry,size:5,mime:'text/plain'};
  const db={async rpc(name,args){
    calls.push([name,args]);
    if(name==='drive_task_member') return {data:role?{kind:'participant',ref:'member_ref_1',task,role,
      display_name:'Fixture',state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()}:null,error:null};
    if(name==='drive_file_read') return {data:null,error:null};
    if(name==='drive_file_offer') return {data:{file:'file_ref_1',version,expires:expiry,authorization_expires:expiry,
      path:stage},error:null};
    if(name==='drive_file_upload_target') return {data:target,error:null};
    throw new Error('Unexpected privileged operation '+name);
  }};
  const storage={from(bucket){
    assert.equal(bucket,'drive-workspace');
    return {async upload(){assert.fail('Agent must never write an admitted version');},
      async createSignedUrl(){assert.fail('No signed read outside the grant');},
      async download(){assert.fail('No storage download for this role');}};
  }};
  return {workspace:driveWorkspace(db,storage,caller,signal,uploadConfig),calls,storageCalls,
    backend:{async target(){return target;},async upload(path,bytes,options){assert.equal(await bytes.text(),'hello');storageCalls.push([path,options]);}}};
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
  assert.equal(f.storageCalls.length,0);
  const result=await acceptWorkspaceUpload(new Request(offered.upload_url,{method:'PUT',headers:{'content-type':'text/plain'},body:'hello'}),uploadConfig.secret,f.backend);
  assert.equal(result.status,201);
  assert.deepEqual(f.storageCalls,[[stage,{upsert:false,contentType:'text/plain'}]]);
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

test('append passes opaque existing file and caps signed PUT to grant or version expiry',async()=>{
  const calls=[];
  const expiry=Date.now()+12_000, expires=new Date(expiry).toISOString();
  const target={path:stage,expires,size:5,mime:'text/plain'};
  let allowed=true;
  const db={async rpc(name,args){
    calls.push([name,args]);
    if(name==='drive_task_member') return {data:{kind:'participant',ref:'member_ref_1',task,role:'worker',
      display_name:'Worker',state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()},error:null};
    if(name==='drive_file_offer') return {data:allowed?{file:'file_ref_1',version,expires:new Date(Date.now()+900_000).toISOString(),authorization_expires:expires,path:stage}:null,error:null};
    assert.equal(name,'drive_file_upload_target');return {data:allowed?target:null,error:null};
  }};
  const ws=driveWorkspace(db,{from(){assert.fail('No native upload token');}},caller,signal,uploadConfig);
  const result=await ws.offer(task,{...input,file:'file_ref_1'});
  assert.equal(calls.find(([name])=>name==='drive_file_offer')[1].p_file,'file_ref_1');
  const token=new URL(result.upload_url).searchParams.get('driveWorkspaceUpload');
  const deadline=Number(token.split('.')[1]);
  assert.ok(deadline*1000<=expiry);
  assert.ok(deadline-Math.floor(Date.now()/1000)<=60);
  assert.ok(result.expires_in>0 && result.expires_in<=12);
  const backend={async target(){return allowed?target:null;},async upload(){assert.fail('Revoked upload must not write');}};
  allowed=false;
  await assert.rejects(ws.offer(task,{...input,file:'file_ref_1'}));
  const response=await acceptWorkspaceUpload(new Request(result.upload_url,{method:'PUT',headers:{'content-type':'text/plain'},body:'hello'}),uploadConfig.secret,backend);
  assert.equal(response.status,403);
  const tampered=new URL(result.upload_url);tampered.searchParams.set('driveWorkspaceUpload',token.replace(/^version_ref_1/,'version_ref_2'));
  assert.equal((await acceptWorkspaceUpload(new Request(tampered,{method:'PUT',body:'hello'}),uploadConfig.secret,{async target(){assert.fail('Invalid signature must not reach SQL');}})).status,403);
});

test('read signing is bounded and never starts after revoke, expiry or Stop',async()=>{
  const calls=[];
  const path='admitted/task_ref_123/file_ref_1/version_ref_1';
  let expiry=Date.now()+15_000, mode='live';
  const db={async rpc(name){
    if(name==='drive_task_member') return {data:mode==='stopped'?null:{kind:'participant',ref:'member_ref_1',task,role:'worker',
      display_name:'Worker',state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()},error:null};
    assert.equal(name,'drive_file_read');
    return {data:mode==='revoked'?null:{path,expires:new Date(expiry).toISOString()},error:null};
  }};
  const ws=driveWorkspace(db,{from(){return {async createSignedUrl(p,ttl){
    calls.push([p,ttl,Date.now()]);if(mode==='revoke-during-sign')mode='revoked';
    return {data:{signedUrl:'https://example.invalid/read'},error:null};
  }};}},caller,signal,uploadConfig);
  const receipt=await ws.read(task,version);
  assert.equal(calls[0][0],path);
  assert.equal(receipt.expires_in,calls[0][1]);
  assert.ok(calls[0][1]<=60 && calls[0][2]+calls[0][1]*1000<=expiry);
  mode='revoked';await assert.rejects(ws.read(task,version));
  mode='live';expiry=Date.now()-1000;await assert.rejects(ws.read(task,version));
  mode='stopped';await assert.rejects(ws.read(task,version));
  assert.equal(calls.length,1);
  mode='revoke-during-sign';expiry=Date.now()+15_000;await assert.rejects(ws.read(task,version));
  assert.equal(calls.length,2);
});

test('upload URL is withheld if authorization disappears during signing',async()=>{
  let checks=0;
  const expires=new Date(Date.now()+60_000).toISOString();
  const db={async rpc(name){
    if(name==='drive_task_member') return {data:{kind:'participant',ref:'member_ref_1',task,role:'worker',
      display_name:'Worker',state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()},error:null};
    if(name==='drive_file_offer')return {data:{file:'file_ref_1',version,expires,authorization_expires:expires,path:stage},error:null};
    assert.equal(name,'drive_file_upload_target');checks++;
    return {data:checks===1?{path:stage,expires,size:5,mime:'text/plain'}:null,error:null};
  }};
  const ws=driveWorkspace(db,{from(){assert.fail('No native upload token');}},caller,signal,uploadConfig);
  await assert.rejects(ws.offer(task,input),/refused/);
  assert.equal(checks,2);
});

test('signed PUT has an absolute 60-second cap and cannot authorize after expiry',async()=>{
  const now=Date.now();
  const minted=await mintWorkspaceUpload(uploadConfig,version,now+900_000);
  assert.ok(minted.deadline*1000<=now+60_000);
  await assert.rejects(mintWorkspaceUpload(uploadConfig,version,now-1000),/expired/);
  const request=new Request(minted.url,{method:'PUT',headers:{'content-type':'text/plain'},body:'hello'});
  const before=Date.now;
  try {
    Date.now=()=>minted.deadline*1000;
    assert.equal((await acceptWorkspaceUpload(request,uploadConfig.secret,{
      async target(){assert.fail('Expired token must not reach SQL');},
      async upload(){assert.fail('Expired token must not write');},
    })).status,403);
  } finally {Date.now=before;}
});

test('signed PUT rechecks grant after consuming bytes and rejects wrong size or MIME',async()=>{
  const expires=new Date(Date.now()+30_000).toISOString();
  const minted=await mintWorkspaceUpload(uploadConfig,version,Date.parse(expires));
  const target={path:stage,expires,size:5,mime:'text/plain'};
  let checks=0;
  const backend={
    async target(){checks++;return checks===1?target:null;},
    async upload(){assert.fail('Revoked or invalid upload must not write');},
  };
  const put=(body,mime)=>new Request(minted.url,{method:'PUT',headers:{'content-type':mime},body});
  assert.equal((await acceptWorkspaceUpload(put('hello','text/plain'),uploadConfig.secret,backend)).status,403);
  assert.equal(checks,2);
  checks=0;
  assert.equal((await acceptWorkspaceUpload(put('longer','text/plain'),uploadConfig.secret,backend)).status,400);
  checks=0;
  assert.equal((await acceptWorkspaceUpload(put('hello','image/png'),uploadConfig.secret,backend)).status,415);
});

test('admission recovers a successful immutable write after a database failure, but refuses different existing bytes',async()=>{
  const object='admitted/task_ref_123/file_ref_1/version_ref_1';
  for(const corrupt of [false,true]){
    const candidate={staging_path:stage,object_path:object,sha256:input.sha256,size:5,mime:'text/plain'};
    const objects=new Map([[stage,new Blob(['hello'],{type:'text/plain'})]]);
    let finalized=false,finalizations=0,writes=0,existingReads=0,authorized=true;
    const db={async rpc(name,args){
      if(name==='drive_task_member')return {data:authorized?{kind:'participant',ref:'manager_ref_1',task,role:'workspace',display_name:'Manager',
        state:'active',epoch:1,host_capabilities:[],joined:new Date().toISOString()}:null,error:null};
      if(name==='drive_file_admission_candidate')return {data:{...candidate,already_admitted:finalized},error:null};
      assert.equal(name,'drive_file_admit');assert.equal(args.p_hash,input.sha256);assert.equal(args.p_size,5);
      finalizations++;
      if(finalizations===1)return {data:null,error:{message:'transient database failure'}};
      finalized=true;return {data:true,error:null};
    }};
    const storage={from(){return {
      async download(path){if(path===object)existingReads++;return {data:objects.get(path)??null,error:objects.has(path)?null:new Error('missing')};},
      async upload(path,bytes,options){
        assert.deepEqual(options,{upsert:false,contentType:'text/plain'});
        if(objects.has(path))return {data:null,error:new Error('already exists')};
        objects.set(path,bytes);writes++;return {data:{},error:null};
      },
    };}};
    const ws=driveWorkspace(db,storage,caller,signal);
    await assert.rejects(ws.admit(task,version),/Drive action refused/);
    assert.equal(await objects.get(object).text(),'hello');
    assert.equal(finalized,false);
    authorized=false;
    await assert.rejects(ws.admit(task,version),/membership refused/);
    assert.equal(finalizations,1);
    assert.equal(existingReads,0);
    authorized=true;
    if(corrupt){
      objects.set(object,new Blob(['wrong'],{type:'text/plain'}));
      await assert.rejects(ws.admit(task,version),/does not match/);
      assert.equal(finalizations,1);
      assert.equal(finalized,false);
      assert.equal(await objects.get(object).text(),'wrong');
    }else{
      assert.deepEqual(await ws.admit(task,version),{version,admitted:true});
      assert.equal(finalized,true);
      assert.equal(finalizations,2);
      assert.equal(await objects.get(object).text(),'hello');
      objects.delete(stage);
      assert.deepEqual(await ws.admit(task,version),{version,admitted:true});
      assert.equal(finalizations,3);
    }
    assert.equal(writes,1);
    assert.ok(existingReads>=1);
  }
});
