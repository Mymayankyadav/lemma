import assert from 'node:assert/strict';

// Model the service-only transaction. Only dispatch to the existing mock
// after confirming the envelope is bound to the original chat and task.
export function guardedOperation(name,args,caller,member){
  if(name!=='drive_chat_perform'){
    assert.ok(name==='drive_task_member'||name==='drive_security_join'||['drive_chat_context','drive_chat_create','drive_chat_join'].includes(name),
      'unguarded Drive service operation '+name);
    return [name,args];
  }
  assert.equal(args.p_owner,caller.owner);
  assert.equal(args.p_client,caller.client);
  assert.equal(args.p_task,member.task);
  assert.equal(args.p_generation,3);
  assert.equal(args.p_epoch,2);
  assert.equal(args.p_participant,member.ref);
  assert.equal(args.p_role,member.role);
  for(const key of ['p_owner','p_client','p_task','p_generation','p_epoch'])assert.ok(!(key in args.p_args));
  return [args.p_operation,args.p_args];
}

// Advance authority only after the first context RPC has succeeded. The
// protected invocation must carry the previous values, including rechecks.
export function transitionAt(db,operation,field,at=1){
  const rpc=db.rpc;
  let seen=0,context=false,changed=false;
  db.rpc=async (name,args)=>{
    if(name==='drive_chat_perform' && args.p_operation===operation && ++seen===at){
      assert.equal(context,true);
      changed=true;
    }
    if(changed && name==='drive_chat_perform' && args[field]!== (field==='p_generation'?4:3)){
      return {error:{code:'42501'},data:null};
    }
    const result=await rpc(name,args);
    if(name==='drive_chat_context')context=!!result.data;
    return result;
  };
  return ()=>assert.equal(changed,true,'missing protected operation '+operation);
}

// The participant and initial context are valid. Exercise both SQL failure
// transports at the committing operation, before a receipt can be returned.
export async function checkPhoneWithdrawal(create,operation,invoke){
  for(const mode of ['denied','abort','reported','thrown']){
    const db=create(),rpc=db.rpc,controller=new AbortController();
    let attempts=0;
    db.rpc=async (name,args)=>{
      if(name!=='drive_chat_perform'||args.p_operation!==operation)return rpc(name,args);
      attempts++;
      if(mode==='abort')controller.abort();
      const code=mode==='denied'?'42501':'LD065';
      if(mode==='thrown')throw Object.assign(new Error('Unavailable'),{code});
      return {data:null,error:{code,message:'Unavailable'}};
    };
    const result=invoke(db,controller.signal);
    if(mode==='abort')await assert.rejects(result,error=>error===controller.signal.reason);
    else assert.deepEqual(await result,mode==='denied'?{code:'denied'}:
      {code:'refused',details:{update_hint:'Lemma on the phone needs an update for this step'}},operation+' '+mode);
    assert.equal(attempts,1,operation+' '+mode);
  }
}
