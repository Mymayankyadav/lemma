import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {callWorkflow} from '../../../supabase/functions/mcp/workflow-hosts.ts'
import {readProposal} from '../../../src/workflows/hosts/proposal.ts'
import {readFile} from 'node:fs/promises'
import {validatePlan} from '../../../src/workflows/plan/index.ts'

const caller={owner:randomUUID(),client:randomUUID(),session:randomUUID(),expiresAt:Math.floor(Date.now()/1000)+300}
const key=randomUUID(),lease=randomUUID(),signal=new AbortController().signal
const fields={provider:'codex',binding_id:randomUUID(),installation_ref:'installation-one',
  workspace_ref:'workspace-one',host_task_ref:'owner-task',mode:'manual'}
const envelope=JSON.parse(await readFile(new URL('../../../contracts/v3/action-proposal.fixtures.json',import.meta.url),'utf8')).valid[0]
const request=envelope.request_id
const scope={request_id:request,revision:7,epoch:0,purpose:'plan',candidate_ref:envelope.candidate_ref,
  text:'Read exactly this line.\nNo other context.',expires:new Date(Date.now()+500000).toISOString()}
const job={kind:'consult',status:'claimed',request_id:request,input_ref:request,revision:1,epoch:0,lease_id:lease}
const report={...fields,lease_id:lease,request_id:request,revision:1,epoch:0,outcome:'ok',result_ref:envelope.result_ref}
const migration=await readFile(new URL('../../../supabase/migrations/20261224010908_os_l89_proposal.sql',import.meta.url),'utf8')
const plan=JSON.parse(migration.match(/plan jsonb:='([^']+)'/)[1])
const result={schemaVersion:1,kind:'Workflow',draftRef:envelope.result_ref,revision:1,limits:['10 min','1 run']}
const proposal={envelope,result,plan}

test('the shared review plan is valid and permits consultation alone',()=>{
  assert.equal(validatePlan(plan).plan.plan_id,'BarConsultation')
  assert.deepEqual(plan.permitted_operations,['consult'])
  assert.deepEqual(plan.root.nodes.map(s=>s.kind),['start','consult','end'])
  assert.equal(plan.budgets.agent_calls,1)
  assert.ok(readProposal(proposal,scope))
})

test('only a scoped lease receives the approved text, with no extra context',async()=>{
  const calls=[]
  const db={rpc:async(name,args)=>{
    calls.push({name,args})
    return {data:name==='workflow_host_call'?job:scope,error:null}
  }}
  const result=await callWorkflow(db,caller,key,'workflow.claim',fields,signal)
  assert.deepEqual(result,{value:{...job,scope}})
  assert.deepEqual(calls.map(c=>c.name),['workflow_host_call','action_bar_payload'])
  assert.equal(calls[1].args.p_lease,lease)
  assert.equal(calls[1].args.p_owner,caller.owner)
  const stale={rpc:async name=>({data:name==='workflow_host_call'?job:{...scope,epoch:1},error:null})}
  assert.deepEqual(await callWorkflow(stale,caller,key,'workflow.claim',fields,signal),{code:'denied'})
})

test('typed report uses the original lease, rejecting unapproved actions with a reason only',async()=>{
  const receipts=[]
  const db={rpc:async(name,args)=>{
    assert.equal(name,'action_bar_report')
    receipts.push(args)
    return {data:args.p_reply?{status:'reported'}:null,error:null}
  }}
  assert.deepEqual(await callWorkflow(db,caller,key,'workflow.report',{...report,proposal},signal),{value:{status:'reported'}})
  assert.deepEqual(receipts[0].p_args,report)
  assert.deepEqual(receipts[0].p_reply,proposal)
  for(const invalid of [
    {...proposal,result:{...result,execute:true}}, {...proposal,result:{...result,kind:'Navigate'}},
    {...proposal,plan:{...plan,extra:'sensitive'}}, {...proposal,envelope:{...envelope,candidate_ref:'foreign'}}
  ]) {
    assert.deepEqual(await callWorkflow(db,caller,key,'workflow.report',{...report,proposal:invalid},signal),{code:'denied'})
    assert.equal(receipts.at(-1).p_reply,null)
    assert.equal(receipts.at(-1).p_reason,'malformed')
  }
})

test('owner routine handles cannot be reported or delegated through a consultation',async()=>{
  const handle='rt1_'+randomUUID()
  const calls=[]
  const db={rpc:async name=>{
    calls.push(name)
    return {data:{...job,input_ref:handle,request_id:handle},error:null}
  }}
  const invalid={...report,result_ref:handle,proposal}
  assert.deepEqual(await callWorkflow(db,caller,key,'workflow.report',invalid,signal),{code:'refused'})
  assert.deepEqual(calls,[])
  assert.deepEqual(await callWorkflow(db,caller,key,'workflow.claim',fields,signal),{code:'denied'})
  assert.deepEqual(calls,['workflow_host_call'])
  const receipt={rpc:async name=>{
    assert.equal(name,'action_bar_report')
    return {data:{status:'reported',input_ref:handle},error:null}
  }}
  assert.deepEqual(await callWorkflow(receipt,caller,key,'workflow.report',{...report,proposal},signal),{code:'denied'})
})
