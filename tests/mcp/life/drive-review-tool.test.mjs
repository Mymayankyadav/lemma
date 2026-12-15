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
function fixture(role,blocked) {
  const calls=[],member={kind:'participant',ref:'actor_00001',task:base.task_ref,role,display_name:'Reviewer',
    host_capabilities:[],state:blocked==='revoked'?'revoked':'active',epoch:2,joined:'2026-12-12T00:00:00Z'};
  let answer;
  return {calls,async rpc(name,args) {
    calls.push(name);
    if(name==='drive_task_member')return {data:['missing','stop'].includes(blocked)?null:member};
    if(name==='drive_chat_context')return {data:{...member,generation:blocked==='old'?4:3}};
    if(name==='drive_security_review'){
      if(!args.p_answer)return {data:{...preview,ignored:'not part of preview'}};
      if(answer&&answer!==args.p_answer.assessment)return {data:null,error:{code:'23505'}};
      answer=args.p_answer.assessment;return {data:{receipt_ref:'receipt_01'}};
    }
    if(name==='drive_chat_file_check')return {data:args.p_ref!==null&&args.p_ref!==ref?null:
      {stage:role==='workspace'?'admission':'review',ref,revision,digest,file:'file_00001',decision:args.p_decision}};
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
