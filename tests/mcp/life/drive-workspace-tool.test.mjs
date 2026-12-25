import {checkPhoneWithdrawal,guardedOperation,transitionAt} from './drive-context-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {driveWorkspace} from '../../../supabase/functions/mcp/drive/tool-workspace.ts';

const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:2_000_000_000};
const signal=new AbortController().signal,base={task_ref:'task_00001',generation:3},key=crypto.randomUUID();
const version='version_001',sha256='c'.repeat(64),file='file_00001',expires=new Date(Date.now()+120_000).toISOString();
const binding={tab_ref:'t1',tab_version:5,profile:'private',site:'https://example.org',recipient:'pending',
  frame:'top',field:'upload',file_ref:file,file_version:2,generation:3};
const request={ref:'request_01',revision:1,digest:sha256};
const run=(db,args)=>driveWorkspace(db,caller,key,{...base,...args},signal);
const proposal={op:'propose_use',version,tab_ref:'t1',field:'upload'};
const offer={op:'offer',name:'notes.txt',mime:'text/plain',size:8,sha256,purpose:'derived'};
function fixture(role='worker',failure,frame='top') {
  const calls=[],member={kind:'participant',ref:'actor_00001',task:base.task_ref,role,display_name:'Writer',
    host_capabilities:[],state:failure==='revoked'?'revoked':'active',epoch:2,joined:'2026-12-12T00:00:00Z'};
  const path='staging/task_00001/file_00001/version_001';
  const storage={from(name){assert.equal(name,'drive-workspace');return {
    async createSignedUrl(target,ttl){assert.equal(target,path.replace('staging','admitted'));assert.ok(ttl<=60);
      calls.push('sign');return {data:{signedUrl:'https://example.org/granted'}};},
  };}};
  return {storage,calls,async rpc(name,args) {
    [name,args]=guardedOperation(name,args,caller,member);
    calls.push(name);
    if(name==='drive_task_member')return {data:failure==='missing'||failure==='stop'?null:member};
    if(name==='drive_chat_context')return {data:{...member,generation:failure==='old'?4:3,phone:failure!=='phone'}};
    if(name==='drive_file_read')return {data:args.p_version!==version||failure==='withdraw'&&calls.includes('sign')?
      null:{path:path.replace('staging','admitted'),expires}};
    if(name==='drive_file_offer')return {data:{file,version,path,expires,authorization_expires:expires}};
    if(name==='drive_file_upload_target')return {data:{path,expires}};
    if(name==='drive_file_list')return {data:[]};
    if(name==='drive_chat_use_binding'){
      assert.equal(args.p_frame,frame);
      return {data:failure==='grant'?null:{...binding,frame:failure==='mismatch'?'top':frame}};
    }
    if(name==='drive_task_request') {
      assert.deepEqual(args.p_binding,{...binding,frame});return {data:{...request,url:'never released',pending_classifications:[binding],policy_facts:[]}};
    }
    assert.fail('unexpected RPC '+name);
  }};
}
test('a Worker reads only the granted version, rechecks after signing and cannot admit',async()=>{
  const db=fixture();
  assert.equal((await run(db,{op:'read',version:'another_01'})).code,'denied');
  assert.ok(!db.calls.includes('sign'));
  assert.equal((await run(db,{op:'read',version})).value.url,'https://example.org/granted');
  assert.equal((await run(fixture('worker','withdraw'),{op:'read',version})).code,'denied');
  assert.deepEqual((await run(db,{op:'versions'})).value,{versions:[],untrusted:true});
  for(const role of ['main','worker','workspace','security','reviewer'])
    assert.equal((await run(fixture(role),{op:'admit',version})).code,'denied');
});
test('a read that waits for the workflow input says so in plain words',async()=>{
  const row=(ref,extra)=>({kind:'file_version',ref,file,task:base.task_ref,...extra});
  const held=rows=>{
    const db=fixture('main'),rpc=db.rpc;
    db.rpc=async(name,args)=>{
      const operation=name==='drive_chat_perform'?args.p_operation:name;
      const result=await rpc.call(db,name,args);
      return operation==='drive_file_read'?{data:null}:operation==='drive_file_list'?{data:rows}:result;
    };
    return db;
  };
  const db=held([row('another_01',{admitted:expires}),row(version,{admitted:expires})]);
  assert.deepEqual(await run(db,{op:'read',version}),{code:'refused',details:{
    reason:'The owner has not allowed reading this file yet. They can allow it in the workflow’s inputs.'}});
  assert.ok(!db.calls.includes('sign'));
  for(const rows of [[],null,[row(version,{})],[row('another_01',{admitted:expires})]])
    assert.deepEqual(await run(held(rows),{op:'read',version}),{code:'denied'});
});
test('offer exposes a timed staging URL only for this version',async t=>{
  const original=globalThis.Deno;
  globalThis.Deno={env:{get:key=>key==='SUPABASE_URL'?'https://test.invalid':'f'.repeat(64)}};
  t.after(()=>{globalThis.Deno=original;});
  const {value}=await run(fixture(),offer);
  assert.equal(value.version,version);
  assert.match(new URL(value.upload_url).searchParams.get("driveWorkspaceUpload"),/^version_001\.[0-9]+\.[a-f0-9]{64}$/);
  assert.ok(value.expires_in>0&&value.expires_in<=120);
  assert.ok(!JSON.stringify(value).includes('staging/'));
});
test('propose_use binds trusted live fields and releases only the new request receipt',async()=>{
  for(const role of ['main','workspace'])assert.deepEqual(await run(fixture(role),proposal),{value:request});
  for(const role of ['worker','reviewer','security'])assert.equal((await run(fixture(role),proposal)).code,'denied');
  for(const extra of [{profile:'personal'},{site:'https://other.invalid'},{recipient:'arbitrary'}])
    assert.equal((await run(fixture('main'),{...proposal,...extra})).code,'denied');
  for(const extra of [{field:''},{field:'n'.repeat(129)},{field:{name:'input'}},{selector:'#field'},
    {policy_request:request},{policy_facts:[]},{pending_classifications:[]},{upload_url:'https://example.org/'}]) {
    const db=fixture('main');
    assert.equal((await run(db,{...proposal,...extra})).code,'denied');
    assert.ok(!db.calls.includes('drive_chat_use_binding'));
    assert.ok(!db.calls.includes('drive_task_request'));
  }
  assert.equal((await run(fixture('main','grant'),proposal)).code,'denied');
  assert.match((await run(fixture('main','phone'),proposal)).details.update_hint,/needs an update/);
});
test('proposal reports phone withdrawal after binding and before request creation',async()=>{
  await checkPhoneWithdrawal(()=>fixture('main'),'drive_task_request',
    (db,signal)=>driveWorkspace(db,caller,key,{...base,...proposal},signal));
});
test('an exact proposed child frame receives no authority and never supplies the recipient',async()=>{
  for(const frame of ['top','https://child.example.org','https://child.example.org:8443']){
    const db=fixture('main',undefined,frame);
    assert.deepEqual(await run(db,{...proposal,frame}),{value:request});
    assert.deepEqual(db.calls.filter(n=>n==='sign'||n==='drive_task_request'),['drive_task_request']);
  }
  const frame='https://child.example.org';
  const mismatch=fixture('main','mismatch',frame);
  assert.equal((await run(mismatch,{...proposal,frame})).code,'denied');
  assert.ok(!mismatch.calls.includes('drive_task_request'));
  for(const frame of ['','http://child.example.org','https://name@child.example.org','https://child.example.org/',
    'https://child.example.org/path','https://child.example.org?x','https://child.example.org#x',
    'https://child.example.org:443','https://CHILD.example.org','https://'+('a'.repeat(121)),null]) {
    const db=fixture('main',undefined,frame);
    assert.equal((await run(db,{...proposal,frame})).code,'denied');
    assert.ok(!db.calls.includes('drive_chat_use_binding'));
  }
});
test('revocation, stop and stale participants prevent every Workspace operation before file lookup',async()=>{
  for(const op of [offer,proposal,{op:'versions'},{op:'read',version}])for(const failure of ['revoked','stop','old','missing']) {
    const db=fixture('main',failure);
    assert.equal((await run(db,op)).code,'denied');
    assert.ok(db.calls.every(n=>['drive_task_member','drive_chat_context'].includes(n)));
  }
});
test('generation and epoch transitions deny file operations, including URL and proposal release',async t=>{
  const original=globalThis.Deno;
  globalThis.Deno={env:{get:key=>key==='SUPABASE_URL'?'https://test.invalid':'f'.repeat(64)}};
  t.after(()=>{globalThis.Deno=original;});
  for(const field of ['p_generation','p_epoch'])for(const [operation,input,at] of [
    ['drive_file_list',{op:'versions'},1],['drive_file_offer',offer,1],
    ['drive_file_read',{op:'read',version},1],['drive_file_read',{op:'read',version},2],
    ['drive_file_upload_target',offer,1],['drive_file_upload_target',offer,2],
    ['drive_chat_use_binding',proposal,1],['drive_task_request',proposal,1],
  ]){
    const db=fixture('main'),changed=transitionAt(db,operation,field,at);
    assert.deepEqual(await run(db,input),{code:'denied'});
    changed();
    assert.equal(db.calls.filter(n=>n===operation).length,at-1);
    if(operation==='drive_file_read')assert.equal(db.calls.includes('sign'),at===2);
  }
});
