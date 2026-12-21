import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { serveLife } from '../../../supabase/functions/mcp/life-profile.ts'
import { admitWidget, proposeWidget, widgetDenial } from '../../../supabase/functions/mcp/widget-proposal.ts'
import { fixture } from '../sql/fixtures/widget-package.mjs'
import { comparePackages, testPackage, packageDigest } from '../../../src/data/widgets/package.ts'
import { evaluateRequest } from '../../../src/widgets/calculation/evaluate.ts'

const issuer = 'https://example.invalid/auth/v1'
const resource = 'https://example.invalid/functions/v1/mcp/life'
const owner = randomUUID(), client = randomUUID(), session = randomUUID()
const caller = { owner, client, session, expiresAt: Math.floor(Date.now()/1000)+300 }
const profile = (overrides={}) => ({
  enabled:true,issuer,resource,
  verify: async () => ({ sub:owner,client_id:client,session_id:session,aud:'authenticated',role:'authenticated',
    is_anonymous:false,iss:issuer,exp:caller.expiresAt }),
  registered: async () => true, widgetProposalsEnabled:async () => true,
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
const source = JSON.stringify(fixture())
const args = {package:source}
const signal = new AbortController().signal

test('proposal page requires positive runtime support and contains no approval or fixture read tool',async()=>{
  const page = await request('tools/list',{cursor:'widget-proposals'})
  assert.deepEqual(page.result.tools.map(t=>t.name),['widget.propose'])
  assert.equal((await call('widget.propose',args)).result.structuredContent.tool,'widget.propose')
  for (const name of ['widget.approve','widget.publish','widget.read']) {
    assert.equal((await call(name,args)).error.code,-32602)
  }
  for (const widgetProposalsEnabled of [undefined,async()=>false,async()=>{throw Error()}]) {
    assert.equal((await call('widget.propose',args,{widgetProposalsEnabled})).error.code,-32602)
  }
  for (const extra of [{owner},{digest:'a'.repeat(64)},{placement:'goal'},{grant:'approve'}]) {
    assert.equal((await call('widget.propose',{...args,...extra})).result.structuredContent.code,'invalid_arguments')
  }
})

test('exact bundle digest covers calculation, layout, fixtures, input declaration, output and installation scope',async()=>{
  const first=fixture(), next=fixture(2)
  next.inputs[0].field='raw'
  next.calculation+=' '
  next.layout+=' '
  next.manifest.history_days++
  const diff=comparePackages(first,next)
  assert.equal(diff.wider,true)
  assert.deepEqual(diff.changed,['inputs','calculation','layout','history_days'])
  const original=await packageDigest(source)
  for (const update of [
    {calculation:next.calculation},{layout:next.layout},{inputs:next.inputs},{manifest:next.manifest},
    {host_version:2},{fixtures:first.fixtures.slice(1)},{output:{...first.output,field:'other'}},{revision:2},{id:'other'},
  ]) assert.notEqual(await packageDigest(JSON.stringify({...first,...update})),original)
})

test('only a compiled and tested immutable proposal reaches storage, with no sample output in the response',async()=>{
  const calls=[]
  const db={rpc:async (name,args)=>{
    calls.push({name,args})
    return {data:name==='widget_admit'?'allowed':true,error:null}
  }}
  const key=randomUUID()
  assert.equal(await admitWidget(db,caller,key,true,signal),'allowed')
  const result=await proposeWidget(db,caller,key,args,signal)
  const digest=await packageDigest(source)
  assert.deepEqual(result,{value:{status:'awaiting_owner',id:'morning',revision:1,digest,passed:2}})
  assert.deepEqual(calls.map(c=>c.name),['widget_admit','widget_propose'])
  assert.deepEqual(calls[1].args,{p_owner:owner,p_oauth_client:client,p_auth_session:session,p_expires_at:caller.expiresAt,
    p_request_key:key,p_source:source,p_digest:digest,p_passed:2})
  assert.equal(await widgetDenial(db,caller,key,'denied',signal),true)
})

test('no submitted inputs or owner resolver reaches a synthetic test',async()=>{
  const runs=[]
  const tested=await testPackage(source,async req=>{
    runs.push(JSON.parse(req.bindings))
    return evaluateRequest(req)
  })
  assert.deepEqual(runs,[{counts:{unit:'count',value:[1,2,3]}},{counts:{unit:'count',value:[1,null,3]}}])
  assert.deepEqual(tested.sample,[1,2,3])
  assert.equal(tested.passed,2)
})

test('reject failed tests, unrecognised fields, extra data, raw reads and mismatched layouts before persistence',async()=>{
  const refused={rpc:async()=>assert.fail('rejected proposal reached storage')}
  const original=fixture()
  const program=JSON.parse(original.calculation)
  const changes=[
    {bindings:{owner}}, {artifact_ref:'foreign-artifact'}, {fixtures:[]}, {host_version:2},
    {fixtures:[{sample:'boundary',expect:[5]}]}, {fixtures:[{sample:'boundary',expect:[1,2,3],bindings:{owner}}]},
    {inputs:[{...original.inputs[0],source:'money.expense'}]},
    {inputs:[{...original.inputs[0],field:'raw'}]}, {inputs:[{...original.inputs[0],nullable:false}]},
    {layout:JSON.stringify({version:1,root:{kind:'text',field:'counts'}})},
    {layout:JSON.stringify({version:1,root:{kind:'table',url:'https://example.invalid'}})},
    {calculation:JSON.stringify({...program,expression:{op:'fetch'}})},
    {output:{...original.output,unit:'seconds'}}, {manifest:{...original.manifest,history_days:32}},
  ]
  for (const change of changes) {
    assert.deepEqual(await proposeWidget(refused,caller,randomUUID(),{
      package:JSON.stringify({...original,...change}),
    },signal),{code:'denied'})
  }
  assert.deepEqual(await proposeWidget(refused,caller,randomUUID(),{
    package:'{"id":"foreign",'+source.slice(1),
  },signal),{code:'denied'})
})
