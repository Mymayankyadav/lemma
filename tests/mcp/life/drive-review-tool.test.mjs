import {checkPhoneWithdrawal,guardedOperation,transitionAt} from './drive-context-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {driveReview} from '../../../supabase/functions/mcp/drive/tool-review.ts';
import {securityCase} from '../../../supabase/functions/mcp/drive/security-case.ts';
const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:2_000_000_000};
const signal=new AbortController().signal,base={task_ref:'task_00001',generation:3},key=crypto.randomUUID();
const ref='version_001',digest='a'.repeat(64),revision=1;
const decide={op:'decide',ref,digest,revision,decision:'reject'};
const assess={op:'assess',ref:'request_01',revision,assessment:'no_objection'};
const preview={ref:assess.ref,revision,case:securityCase({effect:'send',profile:'private',trigger:'private_transfer'})};
const run=(db,args)=>driveReview(db,caller,key,{...base,...args},signal);
function fixture(role,blocked,candidate) {
  const calls=[],member={kind:'participant',ref:'actor_00001',task:base.task_ref,role,display_name:'Reviewer',
    host_capabilities:[],state:blocked==='revoked'?'revoked':'active',epoch:2,joined:'2026-12-12T00:00:00Z'};
  let answer;
  return {calls,async rpc(name,args) {
    [name,args]=guardedOperation(name,args,caller,member);
    calls.push(name);
    if(name==='drive_task_member')return {data:['missing','stop'].includes(blocked)?null:member};
    if(name==='drive_chat_context')return {data:{...member,generation:blocked==='old'?4:3}};
    if(name==='drive_security_review'){
      if(!args.p_answer)return {data:{...preview,ignored:'not part of preview'}};
      if(answer&&answer!==args.p_answer.assessment)return {data:null,error:{code:'23505'}};
      answer=args.p_answer.assessment;return {data:{receipt_ref:'receipt_01'}};
    }
    if(name==='drive_chat_file_check')return {data:args.p_ref!==null&&args.p_ref!==ref?null:
      {stage:role==='workspace'?'admission':'review',ref,revision,digest:candidate?.sha256??digest,file:'file_00001',decision:args.p_decision}};
    if(candidate&&name==='drive_file_admission_candidate'&&args.p_version===ref)return {data:candidate};
    if(candidate&&name==='drive_file_admit'&&args.p_version===ref){
      assert.equal(args.p_hash,candidate.sha256);
      assert.equal(args.p_size,candidate.size);
      return {data:true};
    }
    assert.fail('unexpected RPC '+name);
  }};
}
test('Security receives only its active case, conflicting assessments fail and Owner actions are unreachable',async()=>{
  const db=fixture('security');
  assert.deepEqual(await run(db,{op:'next'}),{value:preview});
  assert.deepEqual(await run(db,assess),{value:{receipt_ref:'receipt_01'}});
  assert.deepEqual(await run(db,{...assess,assessment:'concern'}),{code:'refused',details:{reason:'conflict'}});
  assert.equal((await run(db,decide)).code,'denied');
  for(const role of ['worker','main','workspace','reviewer'])assert.equal((await run(fixture(role),assess)).code,'denied');
});
test('a new Security clarification reports phone withdrawal without becoming a terminal decision',async()=>{
  const input={...base,...assess,assessment:'need_fact',fact:'scope'};
  await checkPhoneWithdrawal(()=>fixture('security'),'drive_security_review',
    (db,signal)=>driveReview(db,caller,key,input,signal));
});
test('only verified roles check the assigned file stage and an Owner request is never a file',async()=>{
  for(const role of ['workspace','reviewer']){
    const db=fixture(role),stage=role==='workspace'?'admission':'review';
    assert.equal((await run(db,{op:'next'})).value.stage,stage);
    assert.deepEqual(await run(db,decide),{value:{stage,ref,revision,decision:'reject'}});
    for(const extra of [{ref:'request_01'},{stage:'owner'},{decision:'approve'},{digest:'b'.repeat(64)}])
      assert.equal((await run(db,{...decide,...extra})).code,'denied');
  }
  for(const role of ['worker','main','security'])assert.equal((await run(fixture(role),decide)).code,'denied');
});
test('all review operations recheck current task generation, membership and Stop first',async()=>{
  for(const op of [{op:'next'},assess,decide])for(const blocked of ['old','revoked','stop','missing']){
    const db=fixture(op===decide?'reviewer':'security',blocked);
    assert.equal((await run(db,op)).code,'denied');
    assert.ok(db.calls.every(n=>['drive_task_member','drive_chat_context'].includes(n)));
  }
});
test('Security review and assessment use the original generation and epoch inside the operation',async()=>{
  for(const field of ['p_generation','p_epoch'])for(const input of [{op:'next'},assess]){
    const db=fixture('security'),changed=transitionAt(db,'drive_security_review',field);
    assert.deepEqual(await run(db,input),{code:'denied'});
    changed();
    assert.ok(!db.calls.includes('drive_security_review'));
  }
});

test('Workspace admission rechecks the original authority around Storage and before committing',async()=>{
  const bytes=new Blob(['test'],{type:'text/plain'});
  const candidate={sha256:'9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',size:4,mime:bytes.type,
    staging_path:'staging/owner_001/task_001/version_001',object_path:'admitted/owner_001/task_001/version_001'};
  const accept={...decide,digest:candidate.sha256,decision:'accept'};
  const manager=()=>{
    const db=fixture('workspace',undefined,candidate);
    db.storage={from(bucket){
      assert.equal(bucket,'drive-workspace');
      return {
        async download(path){assert.equal(path,candidate.staging_path);db.calls.push('download');return {data:bytes}},
        async upload(path,file,opts){
          assert.equal(path,candidate.object_path);assert.equal(file,bytes);assert.equal(opts.upsert,false);
          db.calls.push('upload');return {data:{}};
        },
      };
    }};
    return db;
  };
  const good=manager();
  assert.deepEqual(await run(good,accept),{value:{stage:'admission',ref,revision,decision:'accept'}});
  assert.deepEqual(good.calls.filter(n=>['download','upload','drive_file_admit'].includes(n)),
    ['download','upload','drive_file_admit']);
  for(const field of ['p_generation','p_epoch'])for(const [op,at,count] of [
    ['drive_chat_file_check',1,0],['drive_file_admission_candidate',1,0],['drive_file_admission_candidate',2,1],
    ['drive_file_admission_candidate',3,2],['drive_file_admit',1,2],
  ]){
    const db=manager(),changed=transitionAt(db,op,field,at);
    assert.deepEqual(await run(db,accept),{code:'denied'});
    changed();
    assert.equal(db.calls.includes('download'),count>=1);
    assert.equal(db.calls.includes('upload'),count>=2);
    assert.ok(!db.calls.includes('drive_file_admit'));
  }
});

test('a completed assessment recovers only its own receipt after ordinary membership closes',async()=>{
  const {callDrive}=await import('../../../supabase/functions/mcp/drive/tool-task.ts');
  async function dispatch(input,lookup) {
    const calls=[];
    const db={async rpc(name,params){
      calls.push([name,params]);
      if(name==='drive_task_member')return {data:null};
      if(name==='drive_chat_assessment_receipt')return {data:lookup};
      if(name==='drive_chat_finish')return {data:true};
      assert.fail('No further operation is allowed after closure');
    }};
    const result=await callDrive(db,caller,key,'drive_review',{...base,...input},signal);
    assert.equal(calls[0][0],'drive_task_member');
    assert.equal(calls.at(-1)[0],'drive_chat_finish');
    assert.equal(calls.at(-1)[1].p_outcome,'value' in result?'done':result.code);
    return {result,calls};
  }
  const receipt={receipt_ref:'receipt_01'};
  const recovered=await dispatch(assess,{...receipt,case:preview});
  assert.deepEqual(recovered.result,{value:receipt});
  assert.deepEqual(recovered.calls[1],['drive_chat_assessment_receipt',{
    p_owner:caller.owner,p_oauth_client:caller.client,p_auth_session:caller.session,p_expires_at:caller.expiresAt,
    p_task:base.task_ref,p_generation:base.generation,p_request_key:key,
    p_answer:{kind:'assess',ref:assess.ref,revision,assessment:assess.assessment},
  }]);
  assert.deepEqual((await dispatch({...assess,assessment:'concern'},{conflict:true})).result,
    {code:'refused',details:{reason:'conflict'}});
  for(const lookup of [null,{}, {receipt_ref:'bad'}])
    assert.deepEqual((await dispatch(assess,lookup)).result,{code:'denied'});
  for(const input of [{op:'next'},decide,{...assess,unexpected:true},{...assess,assessment:'need_fact'}]){
    const rejected=await dispatch(input,receipt);
    assert.deepEqual(rejected.result,{code:'denied'});
    assert.deepEqual(rejected.calls.map(([name])=>name),['drive_task_member','drive_chat_finish']);
  }
});
