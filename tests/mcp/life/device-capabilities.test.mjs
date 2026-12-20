import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import test from 'node:test';
import {deviceStatementFrame} from '../../../supabase/functions/mcp/life-device-signature.ts';
import {applyCapabilities} from '../../../supabase/functions/mcp/drive/capabilities.ts';
import fixtures from '../../../contracts/v3/device-capabilities.fixtures.json' with {type:'json'};

const caller={p_owner:crypto.randomUUID(),p_auth_session:crypto.randomUUID()};
const signal=new AbortController().signal;
const report={...fixtures.valid[0],reported_at:new Date().toISOString()};
const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
const {x,y}=publicKey.export({format:'jwk'});
const authority={enrollment:crypto.randomUUID(),
  publicKey:(Buffer.from(y,'base64url').at(-1)&1?'03':'02')+Buffer.from(x,'base64url').toString('hex'),
  keyId:createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex')};
function apply(value,enabled,domain='lemma.device-capabilities.v1',text=JSON.stringify(value)) {
  const calls=[];
  const db={async rpc(name,args){
    calls.push(name);
    assert.equal(args.p_owner,caller.p_owner);
    assert.equal(args.p_device,value.device_id);
    if(name==='drive_capability_authority') return {data:authority};
    assert.equal(name,'drive_report_capabilities');
    assert.equal(args.p_key,authority.enrollment);assert.equal(args.p_request,value.request_id);
    assert.deepEqual(args.p_capabilities,value.capabilities);
    return {data:enabled};
  }};
  const frame=deviceStatementFrame(domain+'\0',caller.p_owner,value.device_id,value.request_id,null,
    createHash('sha256').update(text).digest());
  const signature=sign('sha256',frame,privateKey).toString('base64');
  return {calls,result:applyCapabilities(db,caller,text,signature,signal)};
}
test('the exact signed capability report binds owner, enrollment and domain and returns the flag independently',async()=>{
  for(const enabled of [true,false,undefined]){
    const {calls,result}=apply(report,enabled);
    assert.deepEqual(await result,enabled===undefined?null:{driveTasks:enabled});
    assert.deepEqual(calls,['drive_capability_authority','drive_report_capabilities']);
  }
  const wrong=apply(report,true,'lemma.device-result.v1');
  assert.equal(await wrong.result,null);
  assert.deepEqual(wrong.calls,['drive_capability_authority']);
});
test('unknown, duplicate, stale or extended reports never reach a device write',async()=>{
  for(const fields of [{capabilities:['future']},{capabilities:['drive_task_v1','drive_task_v1']},
    {profile:'personal'},{reported_at:'2000-01-01T00:00:00Z'}]) {
    const {calls,result}=apply({...report,...fields},true);
    assert.equal(await result,null);
    assert.deepEqual(calls,[]);
  }
  const duplicate=apply(report,true,undefined,JSON.stringify(report).replace('{','{"capabilities":[],'));
  assert.equal(await duplicate.result,null);
  assert.deepEqual(duplicate.calls,[]);
});
