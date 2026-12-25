import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {callWorkflow} from '../../../supabase/functions/mcp/workflow-hosts.ts'
import {attachedPickup} from '../../../src/workflows/hosts/pickup.ts'

const {valid,invalid}=JSON.parse(await readFile(new URL('../../../contracts/v3/action-pickup.fixtures.json',import.meta.url),'utf8'))
const owner=randomUUID()
const now=Date.parse('2026-12-21T09:00:00Z')
const fields={provider:'codex',mode:'pull',binding_id:randomUUID(),installation_ref:'test-installation',
  workspace_ref:'test-workspace',host_task_ref:'test-host-task'}
const caller={owner,client:randomUUID(),session:randomUUID(),expiresAt:Math.floor(now/1000)+600}
const key=randomUUID(),signal=new AbortController().signal
const pickup=valid.find(p=>p.mode==='active')
const lease=randomUUID(),receipt=randomUUID()
function claimed(request_id) {
  const expires=new Date(now+30000).toISOString()
  return {kind:'consult',status:'claimed',request_id,input_ref:request_id,reply_schema:'result_ref',lease_id:lease,
    revision:1,epoch:2,deadline:expires,lease_until:expires}
}
const scope={request_id:pickup.request_id,revision:7,epoch:2,purpose:'probe',candidate_ref:randomUUID(),
  expires:new Date(now+600000).toISOString(),text:'Test this connection only.'}
const answer=async job=>({result_ref:'test-reply',proposal:{
  envelope:{protocol_version:3,request_id:job.request_id,candidate_ref:job.scope.candidate_ref,epoch:2,
    revision:7,result_ref:'test-reply',kind:'Unavailable'},
  result:{kind:'Unavailable',schemaVersion:1,reasonCode:'not_supported',message:'Lemma cannot do that yet.',safeAlternatives:[]},
}})

test('strict pickup scopes keep the one-use admission and reject new permissions',async()=>{
  let count=0
  const db={rpc:async(name,args)=>{
    count++
    assert.equal(name,'action_bar_pickup_claim')
    assert.equal(args.p_owner,owner)
    assert.equal(args.p_request_key,key)
    assert.equal(args.p_auth_session,caller.session)
    return {data:{status:'idle'},error:null}
  }}
  for (const candidate of valid) {
    assert.deepEqual(await callWorkflow(db,caller,key,'workflow.claim',{...fields,pickup:candidate},signal),
      {value:{status:'idle'}})
  }
  for (const candidate of [...invalid,{...pickup,text:'unreviewed'}, {...pickup,owner}, {...pickup,grant:true}]) {
    assert.deepEqual(await callWorkflow(db,caller,key,'workflow.claim',{...fields,pickup:candidate},signal),{code:'refused'})
  }
  assert.equal(count,valid.length)
})

test('a different request or scheduled start cannot reach the scoped payload',async()=>{
  for (const stale of [claimed(randomUUID()),{...claimed(pickup.request_id),kind:'start'},
    {...claimed(pickup.request_id),input_ref:'wrong-ref'}]) {
    const db={rpc:async name=>{
      assert.equal(name,'action_bar_pickup_claim')
      return {data:stale,error:null}
    }}
    assert.deepEqual(await callWorkflow(db,caller,key,'workflow.claim',{...fields,pickup},signal),{code:'denied'})
  }
})

for (const provider of ['codex','claude_code']) test(provider+' uses one explicit scoped claim and the ordinary report lease',async()=>{
  const binding={...fields,provider,owner,expires_ms:now+60000}
  const calls=[]
  let paused=false
  const io={current:()=>!paused,visible:()=>true,now:()=>now,wait:async()=>assert.fail('unexpected retry')}
  const runtime={
    probe:async()=>({...binding,authenticated:true,revoked:false,modes:['pull'],tools:['workflow.claim','workflow.report']}),
    call:async(tool,args)=>{
      calls.push({tool,args})
      if(tool==='workflow.claim')return {...claimed(pickup.request_id),scope}
      return {status:'reported',receipt_id:receipt}
    },
  }
  assert.equal(await attachedPickup(binding,runtime,pickup,answer,io),1)
  assert.deepEqual(calls.map(c=>c.tool),['workflow.claim','workflow.report'])
  assert.deepEqual(calls[0].args,{...fields,provider,pickup})
  assert.equal(calls[1].args.lease_id,lease)
  assert.equal(calls[1].args.request_id,pickup.request_id)
  assert.equal(calls[1].args.revision,1)
  assert.equal(calls[1].args.proposal.envelope.revision,7)
  assert.equal(calls[1].args.pickup,undefined)
  calls.length=0
  await attachedPickup(binding,runtime,pickup,async job=>{paused=true;return answer(job)},io)
  assert.deepEqual(calls.map(c=>c.tool),['workflow.claim'])
  assert.equal(await attachedPickup(binding,runtime,pickup,answer,io),0)
})

test('quota, a lost installation or an unrelated lease ends this owner-started window',async()=>{
  const binding={...fields,owner,expires_ms:now+60000}
  for(const condition of ['quota','different','unrelated']){
    const calls=[]
    const runtime={
      probe:async()=>({...binding,authenticated:true,revoked:false,modes:['pull'],tools:['workflow.claim','workflow.report'],
        installation_ref:condition==='different'?'another-install':binding.installation_ref}),
      call:async tool=>{
        calls.push(tool)
        return condition==='quota'?{status:'backoff',retry_at:new Date(now+60000).toISOString()}:{...claimed(randomUUID()),scope}
      },
    }
    await attachedPickup(binding,runtime,pickup,async()=>assert.fail('unapproved consultation'),
      {current:()=>true,visible:()=>true,now:()=>now,wait:async()=>assert.fail('unexpected retry')})
    assert.deepEqual(calls,condition==='different'?[]:['workflow.claim'])
  }
})
