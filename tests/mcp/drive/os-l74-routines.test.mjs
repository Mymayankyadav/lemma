import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import {workflowWorker} from '../../../supabase/functions/mcp/drive/workflows.ts'
import {callWorkflow} from '../../../supabase/functions/mcp/workflow-hosts.ts'
import fixtures from '../../../contracts/v3/workflow-advance.fixtures.json' with {type: 'json'}

const [batch] = fixtures.valid
const caller = {owner: randomUUID(), client: randomUUID(), session: randomUUID(), expiresAt: Math.floor(Date.now()/1000)+600}
const signal = new AbortController().signal
const task = 'fixture-task'
const input_ref = 'rt1_' + randomUUID()
const checkpoint = {state: 'running', node_id: 'start', steps: 0, value_ref: input_ref, loop_path: []}
function worker(data) {
  return workflowWorker({async rpc(name) {
    if (name === 'drive_task_member') return {data: {kind:'participant', ref:'member-1', task, role:'main',
      display_name:'Runner', host_capabilities:[], state:'active', epoch:1, joined:new Date().toISOString()}}
    if (name === 'workflow_claim') return {data: {
      run_id: batch.run_id, binding_id: batch.binding_id, plan_id: 'demo', revision: 1,
      epoch: 0, version: 0, lease_id: batch.lease_id, lease_until: new Date(Date.now() + 30000).toISOString(),
      deadline: new Date(Date.now() + 90000).toISOString(), checkpoint: data, pending: [],
    }}
    assert.fail('Unexpected transition')
  }}, caller, task, batch.binding_id, signal)
}
test('OS-L74 accepts an opaque routine reference only on an empty initial checkpoint', async () => {
  const result = await worker(checkpoint).claim(batch.run_id, 0)
  assert.deepEqual(result.checkpoint, checkpoint)
  for (const extra of [{steps:1},{loop_path:[1]},{value_ref:'rt1_invalid'},{approved:true},{args:{answer:'raw'}}]) {
    await assert.rejects(worker({...checkpoint,...extra}).claim(batch.run_id, 0))
  }
})
test('OS-L74 never delegates the owner handle as transition data, host input or host output', async () => {
  for (const patch of [{checkpoint},{requests:[{...batch.requests[0],input_ref}]},
    {receipts:[{delivery_id:randomUUID(),result_ref:input_ref}]}]) {
    await assert.rejects(worker(checkpoint).advance({...batch,...patch}), /cannot be delegated/)
  }
  const fields = {binding_id:randomUUID(),provider:'codex',mode:'pull',
    installation_ref:'fixture-install',workspace_ref:'fixture-workspace',host_task_ref:'fixture-task'}
  const db = {rpc: async () => ({data: {status:'claimed',input_ref},error:null})}
  assert.deepEqual(await callWorkflow(db,caller,randomUUID(),'workflow.claim',fields,signal),{code:'denied'})
  assert.deepEqual(await callWorkflow(db,caller,randomUUID(),'workflow.report',{...fields,request_id:randomUUID(),
    lease_id:randomUUID(),revision:1,epoch:0,outcome:'ok',result_ref:input_ref},signal),{code:'refused'})
})

test('OS-L74 keeps initial routine handles and signed phone snapshots behind independent checks', async () => {
  const initial = await worker(checkpoint).claim(batch.run_id,0)
  assert.equal('inputs' in initial,false)
  const inputs = {ready:false,count:0,document:'document-1'}
  const claim = patch => workflowWorker({}, {action:'workflow_claim',
    relay:async () => ({...initial,inputs,...patch})}, task, batch.binding_id, signal).claim(batch.run_id,0)
  assert.deepEqual(await claim({}), {...initial,inputs})
  for (const malformed of [null,[],{nested:{token:'invalid'}},{number:Infinity},{text:'x'.repeat(513)}]) {
    await assert.rejects(claim({inputs:malformed}), /Invalid input snapshot/)
  }
  for (const patch of [{checkpoint:{...checkpoint,steps:1}},{checkpoint:{...checkpoint,loop_path:[1]}},
    {checkpoint:{...checkpoint,value_ref:'rt1_invalid'}},{pending:[{}]}]) {
    await assert.rejects(claim(patch), /Invalid routine entry/)
  }
  const relay = async () => assert.fail('Unexpected signed transition')
  const signed = workflowWorker({}, {action:'workflow_advance',relay},task,batch.binding_id,signal)
  await assert.rejects(signed.advance({...batch,checkpoint}), /cannot be delegated/)
  await assert.rejects(signed.advance({...batch,binding_id:'other-binding'}), /binding mismatch/)
})
