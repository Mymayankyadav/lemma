import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash, generateKeyPairSync, randomUUID, sign} from 'node:crypto'
import {applyDriveStatement} from '../../../supabase/functions/mcp/drive/owner-statements.ts'
import {deviceStatementFrame} from '../../../supabase/functions/mcp/life-device-signature.ts'
import {compilePlan} from '../../../src/workflows/interpreter/compiler.ts'
import plans from '../../../contracts/v3/workflow-plan.fixtures.json' with {type:'json'}
import batches from '../../../contracts/v3/workflow-advance.fixtures.json' with {type:'json'}
import shared from '../sql/fixtures/os-l70-candidate.json' with {type:'json'}

const hash=value=>createHash('sha256').update(value).digest('hex')
const now=()=>new Date(Date.now()+60000).toISOString()
const plan=plans.valid[0], batch=batches.valid[0]
const task='fixture-task', device=randomUUID(), owner=randomUUID(), session=randomUUID()
const seat={browser_session_ref:randomUUID(),generation:1,tab_ref:'t1',profile:'personal',tab_version:1}
const pick={run_id:batch.run_id,epoch:0,version:0}
const grant={run_id:pick.run_id,epoch:0,binding_id:batch.binding_id}
const choice={...pick,plan_id:plan.plan_id,revision:1,state:'running',owner_paused:false,can_resume:false}
const context={...choice,...seat,...grant,plan,participant_ref:'main-fixture',grant_expires:now(),deadline:now(),
  checkpoint:batch.checkpoint,input_ref:'input-fixture',capabilities:[],versions:{},stages:[]}
const caller={p_owner:owner,p_auth_session:session}
const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'})
const {x,y}=publicKey.export({format:'jwk'})
const point=(Buffer.from(y,'base64url').at(-1)&1?'03':'02')+Buffer.from(x,'base64url').toString('hex')
const keyId=hash(publicKey.export({type:'spki',format:'der'}))
function relay(result) {
  const calls=[]
  const db={async rpc(name,params) {
    calls.push({name,params})
    assert.equal(params.p_owner,owner)
    assert.equal(params.p_auth_session,session)
    if (name==='drive_device_authority') return {data:{publicKey:point,keyId}}
    assert.ok(['workflow_phone_action','drive_owner_apply'].includes(name))
    return {data:result}
  }}
  function send(op,args={},alter={},approval=false) {
    const json=JSON.stringify(approval ? {...JSON.parse(shared.statement_json),key_id:keyId,device_id:device,
      statement_id:randomUUID(),expires_at:now(),...args} : {device_id:device,task,statement_id:randomUUID(),
      expires_at:now(),op,args:{...seat,...args}})
    const domain=approval?'drive-decision-v1':'lemma.drive-device.v1'
    const signed=JSON.parse(json)
    const frame=deviceStatementFrame(domain+'\0',owner,device,signed.statement_id,null,Buffer.from(hash(json),'hex'))
    const signature=sign('sha256',frame,privateKey).toString('base64')
    return applyDriveStatement({caller,db,json:JSON.stringify({...signed,...alter}),signature,
      signal:new AbortController().signal},approval)
  }
  return {send,calls}
}

test('signed device discovery projects existing choices and compiles only the stored plan',async()=>{
  const list=relay({runs:[{...choice,private:'omit'}]})
  assert.deepEqual(await list.send('workflow_list'),{runs:[choice]})
  const {send,calls}=relay({...context,program:'ignore this',owner:'omit',inputs:{private:true}})
  const result=await send('workflow_context',pick)
  assert.equal(result.program,JSON.stringify(compilePlan(plan)))
  assert.equal(result.program_digest,hash(result.program))
  for(const key of ['plan','inputs','owner','client','auth_session']) assert.ok(!(key in result))
  assert.deepEqual(calls.map(c=>c.name),['drive_device_authority','workflow_phone_action'])
  const signed=calls[1].params.p_statement
  assert.equal(signed.domain,'lemma.drive-device.v1')
  assert.equal(signed.key_id,keyId)
  assert.deepEqual(signed.args,{...seat,...pick})
  assert.equal(await relay({...context,version:3}).send('workflow_context',pick),null)
  assert.equal(await relay({...context,profile:'private'}).send('workflow_context',pick),null)
  await assert.rejects(relay({...context,plan:{...plan,executable:'unsupported'}}).send('workflow_context',pick))
})

test('no program, authority, extra fields or operation can enter the relay without a verified exact statement',async()=>{
  const {calls,send}=relay({})
  for(const change of [{owner},{client:owner},{program:'invalid'},{profile:'private'},{tab_version:0},{generation:0},
    {browser_session_ref:session.toUpperCase()},{participant_ref:'main-fixture'},{tab_ref:'https://example.invalid'}]) {
    assert.equal(await send('workflow_context',{...pick,...change}),null)
  }
  assert.equal(await send('workflow_anything',{}),null)
  assert.equal(await send('workflow_advance',{batch:{...batch,client:owner}}),null)
  assert.equal(await send('workflow_effect',{...grant,lease_id:randomUUID(),delivery_id:'invalid'}),null)
  assert.deepEqual(calls,[])
  assert.equal(await send('workflow_list',{},{task:'other-task'}),null)
  assert.deepEqual(calls.map(c=>c.name),['drive_device_authority'])
})

test('device and worker use one validated lease and receipt shape with no service identity exposed',async()=>{
  const deadline=new Date(Date.now()+120000).toISOString()
  const row={...choice,...grant,lease_id:batch.lease_id,lease_until:now(),deadline,checkpoint:batch.checkpoint,
    pending:[],inputs:{limit:5,again:false},secret:'omitted'}
  const result=await relay(row).send('workflow_claim',grant)
  assert.deepEqual(result.inputs,row.inputs)
  assert.equal(result.lease_id,batch.lease_id)
  assert.ok(!('secret' in result))
  await assert.rejects(relay({...row,inputs:{nested:{}}}).send('workflow_claim',grant))
  await assert.rejects(relay({...row,binding_id:'other-binding'}).send('workflow_claim',grant))
  const receipt={run_id:batch.run_id,version:1,epoch:0,event_id:batch.event_id,deliveries:[randomUUID()]}
  assert.deepEqual(await relay(receipt).send('workflow_advance',{batch}),receipt)
  await assert.rejects(relay({...receipt,version:2}).send('workflow_advance',{batch}))
  assert.deepEqual(await relay({epoch:1}).send('workflow_stop',{run_id:pick.run_id,epoch:0}),{epoch:1})
  assert.equal(await relay({epoch:0}).send('workflow_stop',{run_id:pick.run_id,epoch:0}),null)
})

test('stage classification, decision and manager receipt carry only their exact delivery',async()=>{
  const delivery_id=randomUUID(), args={...grant,lease_id:randomUUID(),delivery_id}
  const {request:{ref:request_ref,revision,digest}}=shared
  const stage={delivery_id,stage_ref:randomUUID(),alias:'workspace',expected_version:1,request_ref,revision,digest}
  const decision_ref=randomUUID()
  for(const row of [
    {delivery_id,state:'waiting'}, {...stage,state:'classifying'}, {...stage,result_ref:stage.stage_ref},
    {...stage,decision_ref,state:'approved',result_ref:decision_ref},
    {...stage,decision_ref,receipt_ref:randomUUID(),result_ref:'saved-file'},
  ]) {
    for (const op of ['workflow_effect','workflow_reconcile']) {
      assert.deepEqual(await relay({...row,untrusted:'omit'}).send(op,args),row)
      assert.equal(await relay({...row,delivery_id:randomUUID()}).send(op,args),null)
    }
  }
  assert.equal(await relay({...stage,decision_ref,state:'approved',result_ref:randomUUID()}).send('workflow_effect',args),null)
})

test('A42 signs the same candidate digest bytes, using only the existing approval key path',async()=>{
  const wire=JSON.parse(shared.statement_json)
  assert.equal(Buffer.byteLength(shared.statement_json),558)
  assert.equal(hash(shared.statement_json),shared.statement_sha256)
  assert.equal(hash(shared.statement_json),'c88f7a3a50a7517035568e916139933f1063b9fc475a15df29b07f36f66bd5b9')
  assert.equal(wire.candidate_digest,shared.request.candidate.digest)
  assert.equal(wire.digest,shared.request.digest)
  const {calls,send}=relay({outcome:'approved'})
  assert.equal(await send(null,{candidate_digest:'invalid'},{},true),null)
  assert.equal(await send(null,{domain:'drive-participant-v1',action:'confirm'},{},true),null)
  assert.deepEqual(calls,[])
  assert.equal(await send(null,{},{candidate_digest:'a'.repeat(64)},true),null)
  assert.deepEqual(await send(null,{},{},true),{outcome:'approved'})
  assert.equal(calls.at(-1).name,'drive_owner_apply')
  assert.equal(calls.at(-1).params.p_statement.candidate_digest,wire.candidate_digest)
})

test('calendar discovery fails silent on an invalid quiet zone and rejects client-selected grant changes',async()=>{
  const blocked={plan_id:'needs-input',revision:1,reason:'needs_input'}
  const {calls,send}=relay({notifications:true,slots:[],unavailable:[blocked],quiet:{timeZone:'not-a-zone'}})
  assert.deepEqual(await send('workflow_due'),{notifications:false,slots:[],unavailable:[blocked],quiet_until_ms:null})
  const args={plan_id:'calendar',revision:1,slot:'cal_20261201_1200'}
  for (const override of [{participant_ref:'main-other'},{due_ms:Date.now()},{revision:0},{inputs:{}},{active:true}]) {
    assert.equal(await send('workflow_schedule_start',{...args,...override}),null)
  }
  assert.equal(calls.length,2)
  const receipt={run_id:randomUUID()}
  assert.deepEqual(await relay(receipt).send('workflow_schedule_start',args),receipt)
})

test('an attended group capability names only a compiled, versioned group resource',async()=>{
  const alias='g_'+randomUUID()
  const step={node_id:'read_group',kind:'group',effect:'read',alias,what:'date',
    changed_only:false,until:'all',if_missing:'skip',afterwards:'close'}
  const source={alias,kind:'tab_group',version:2,grant_ref:alias,ports:[{name:'pages',value_type:'table',unit:'none'}]}
  const candidate={...plan,resources:[source],trigger:{kind:'manual'},permitted_operations:['read'],output_schema:[],
    root:{nodes:[plan.root.nodes[0],step,{kind:'end',node_id:'finish',effect:'none',outputs:[]}]}}
  const row={...context,plan:candidate,versions:{[alias]:2},capabilities:['group']}
  const info=await relay(row).send('workflow_context',pick)
  assert.deepEqual(info.versions,{[alias]:2})
  assert.deepEqual(info.capabilities,['group'])
  assert.deepEqual(JSON.parse(info.program).instructions[1].outputs,source.ports)
  for (const change of [{plan},{versions:{}},{versions:{[alias]:3}},{capabilities:['group','group']},
    {capabilities:['group','type']},{capabilities:['group','press']},{capabilities:['group','save']}]) {
    assert.equal(await relay({...row,...change}).send('workflow_context',pick),null)
  }
})

test('signed group evidence is accepted only beside a single bounded read or receipt',async()=>{
  const pages=Array.from({length:5},()=>({ref:randomUUID(),private:false}))
  const group={phase:'start',alias:'g_'+randomUUID(),source_version:1,visible:true,cookies:false,pages}
  const delivery_id=randomUUID()
  const receipt={run_id:pick.run_id,event_id:batch.event_id,version:1,epoch:0,deliveries:[delivery_id]}
  const {send,calls}=relay(receipt)
  assert.deepEqual(await send('workflow_advance',{batch,group}),receipt)
  assert.deepEqual(calls.at(-1).params.p_statement.args.group,group)
  const returned={...batch,requests:[],receipts:[{delivery_id,result_ref:randomUUID()}]}
  const finish={...group,phase:'finish',completed:3}
  const confirmed={...receipt,deliveries:[]}
  assert.deepEqual(await relay(confirmed).send('workflow_advance',{batch:returned,group:finish}),confirmed)
  const present={...group,phase:'present'}
  const target=relay(null)
  assert.equal(await target.send('workflow_claim',{...grant,group:present}),null)
  assert.deepEqual(target.calls.at(-1).params.p_statement.args.group,present)
  const blocked=relay(null)
  for (const change of [{phase:'present'},{visible:false},{source_version:0},{pages:[]},{pages:[...pages,pages[0]]},
    {pages:[pages[0],pages[0]]},{pages:[{...pages[0],private:true}]},{pages:[{...pages[0],title:'omit'}]},
    {cookies:true},{press:'submit'},{form:true},{save:true},{type:'text'},{completed:1}]) {
    assert.equal(await blocked.send('workflow_advance',{batch,group:{...group,...change}}),null)
  }
  for (const operation of ['write','notify','stage','approval','transform','capture']) {
    const requests=[{...batch.requests[0],operation}]
    assert.equal(await blocked.send('workflow_advance',{batch:{...batch,requests},group}),null)
  }
  for (const completed of [-1,6,'1',null]) {
    assert.equal(await blocked.send('workflow_advance',{batch:returned,group:{...finish,completed}}),null)
  }
  assert.equal(await blocked.send('workflow_claim',{...grant,group}),null)
  assert.equal(await blocked.send('workflow_context',{...pick,group:present}),null)
  assert.deepEqual(blocked.calls,[])
})
