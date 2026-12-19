import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { serveLife } from '../../../supabase/functions/mcp/life-profile.ts'
import { admitWorkflow, callWorkflow, recordWorkflowDenial } from '../../../supabase/functions/mcp/workflow-hosts.ts'

const issuer = 'https://example.invalid/auth/v1'
const resource = 'https://example.invalid/functions/v1/mcp/life'
const owner = randomUUID(), client = randomUUID(), session = randomUUID()
const caller = { owner, client, session, expiresAt: Math.floor(Date.now()/1000)+300 }
const profile = (overrides={}) => ({
  enabled:true,issuer,resource,
  verify: async () => ({ sub:owner,client_id:client,session_id:session,aud:'authenticated',role:'authenticated',
    is_anonymous:false,iss:issuer,exp:caller.expiresAt }),
  registered: async () => true, workflowHostsEnabled:async () => true,
  admit:async (_caller,_key,_tool,valid) => valid ? 'allowed' : 'invalid_arguments',
  recordDenial:async () => true,
  call:async (_caller,_key,tool) => ({value:{tool}}),
  ...overrides,
})
const request = async (method,params,overrides) => {
  const headers = {'Content-Type':'application/json','Accept':'application/json, text/event-stream',
    'Authorization':'Bearer a.b.c','Mcp-Method':method,'MCP-Protocol-Version':'2025-11-25',
    ...(params.name ? {'Mcp-Name':params.name} : {})}
  const req = new Request(resource,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
  return (await serveLife(req,profile(overrides))).json()
}
const call = (name,args,overrides) => request('tools/call',{name,arguments:args},overrides)
const fields = { binding_id:randomUUID(), provider:'claude_code', mode:'manual',
  workspace_ref:'fixture-space', host_task_ref:'fixture-task',installation_ref:'fixture-install' }
const report = {...fields,request_id:randomUUID(),lease_id:randomUUID(),revision:1,epoch:0,outcome:'ok',result_ref:'result-ref'}

test('separate host discovery is gated and never introduces Inbox operations',async () => {
  const enabled = await request('tools/list',{cursor:'workflow-hosts'})
  assert.deepEqual(enabled.result.tools.map(t=>t.name),['workflow.claim','workflow.report'])
  assert.equal((await call('workflow.claim',fields)).result.structuredContent.tool,'workflow.claim')
  assert.equal((await call('workflow.report',report)).result.structuredContent.tool,'workflow.report')
  for (const workflowHostsEnabled of [undefined,async()=>false,async()=>{throw Error()}]) {
    assert.equal((await request('tools/list',{cursor:'workflow-hosts'},{workflowHostsEnabled})).error.code,-32602)
    assert.equal((await call('workflow.claim',fields,{workflowHostsEnabled})).error.code,-32602)
  }
})

test('claims and reports reject grants, owner substitution, fake leases, unsupported wake and raw values',async () => {
  const reject = {call:async()=>assert.fail('invalid input reached the gateway')}
  for (const more of [{owner},{op:'intake.next'},{mode:'wake'},{workspace_ref:'https://example.invalid/'}]) {
    assert.equal((await call('workflow.claim',{...fields,...more},reject)).result.structuredContent.code,'invalid_arguments')
  }
  for (const more of [{lease_id:'invalid'},{result_ref:'raw text here'},{attempt:1},{epoch:-1},{outcome:'quota'}]) {
    assert.equal((await call('workflow.report',{...report,...more},reject)).result.structuredContent.code,'invalid_arguments')
  }
  const quota = {...report,outcome:'quota'}
  delete quota.result_ref
  assert.equal((await call('workflow.report',quota)).result.structuredContent.tool,'workflow.report')
})

test('gateway scopes each admission, call and denial to the verified identity and server request key', async () => {
  const key = randomUUID(), signal = new AbortController().signal
  const calls = []
  const db = {rpc:async (name,args)=>{
    calls.push({name,args})
    return {data:name.endsWith('admit')?'allowed':name.endsWith('denial')?true:null,error:null}
  }}
  assert.equal(await admitWorkflow(db,caller,key,'workflow.claim',true,signal),'allowed')
  assert.deepEqual(await callWorkflow(db,caller,key,'workflow.claim',fields,signal),{code:'denied'})
  assert.equal(await recordWorkflowDenial(db,caller,key,'denied',signal),true)
  assert.deepEqual(calls.map(c=>c.name),['workflow_host_admit','workflow_host_call','workflow_host_denial'])
  assert.deepEqual(calls[1].args,{p_request_key:key,p_owner:owner,p_oauth_client:client,p_auth_session:session,
    p_expires_at:caller.expiresAt,p_tool:'workflow.claim',p_args:fields})
  assert.deepEqual(await callWorkflow(db,caller,key,'workflow.claim',{...fields,owner},signal),{code:'refused'})
  assert.equal(calls.length,3)
})
