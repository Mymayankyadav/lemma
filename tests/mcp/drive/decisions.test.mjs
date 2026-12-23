import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import schema from '../../../contracts/v2/drive-decision.schema.json' with {type:'json'};
import fixtures from '../../../contracts/v2/drive-decision.fixtures.json' with {type:'json'};
import {driveDecisions} from '../../../supabase/functions/mcp/drive/decisions.ts';
import {verifyOwnerStatement,applyDriveStatement} from '../../../supabase/functions/mcp/drive/owner-statements.ts';
import {deviceStatementFrame} from '../../../supabase/functions/mcp/life-device-signature.ts';

const uuid=()=>crypto.randomUUID();
const caller={p_owner:uuid(),p_auth_session:uuid()};
const signal=new AbortController().signal, device=uuid(), enrollment=uuid();
const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
const {x,y}=publicKey.export({format:'jwk'});
const authority={
  publicKey:(Buffer.from(y,'base64url').at(-1)&1?'03':'02')+Buffer.from(x,'base64url').toString('hex'),
  keyId:createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex'),
};
const signed=(body,domain=body.domain,json=JSON.stringify(body))=>{
  const frame=deviceStatementFrame(domain+'\0',caller.p_owner,device,body.statement_id,null,createHash('sha256').update(json).digest());
  const signature=sign('sha256',frame,privateKey).toString('base64');
  return {caller,signal,json,signature,db:{async rpc(name,args){
    assert.equal(name,'drive_device_authority');
    assert.equal(args.p_owner,caller.p_owner);
    assert.equal(args.p_device,device);
    assert.equal(args.p_enrollment,body.enrollment_id??null);
    return {data:authority};
  }}};
};
const ownerBody=(domain,action)=>({domain,action,task:'task_fixture_1',ref:'request_fixture_1',revision:1,generation:2,
  digest:'a'.repeat(64),device_id:device,enrollment_id:enrollment,key_id:authority.keyId,statement_id:uuid(),
  expires_at:new Date(Date.now()+60000).toISOString()});

test('decision wire fixtures remain closed across approval, dispatch and receipt',()=>{
  const ajv=new Ajv2020({strict:true});
  ajv.addFormat('date-time',value=>Number.isFinite(Date.parse(value)));
  const validate=ajv.compile(schema);
  for(const fixture of fixtures.valid) assert.ok(validate(fixture),JSON.stringify(validate.errors));
  for(const fixture of fixtures.invalid) assert.equal(validate(fixture),false);
});
test('all four owner operations require exact signed bytes, domain and enrolled approval key',async()=>{
  for(const [domain,action] of [['drive-decision-v1','approve'],['drive-participant-v1','confirm'],
    ['security-appointment-v1','confirm'],['security-case-release-v1','release']]){
    const body=ownerBody(domain,action), input=signed(body);
    assert.deepEqual(await verifyOwnerStatement(domain,input),body);
    for(const change of [{revision:2},{digest:'b'.repeat(64)},{generation:3},{ref:'other_123'},{device_id:uuid()}]){
      const altered={...input,json:JSON.stringify({...body,...change})};
      if(change.device_id) altered.db={rpc:async()=>({data:authority})};
      assert.equal(await verifyOwnerStatement(domain,altered),null);
    }
    assert.equal(await verifyOwnerStatement(domain,signed(body,'other-domain')),null);
    assert.equal(await verifyOwnerStatement(domain,signed({...body,expires_at:'2000-01-01T00:00:00Z'})),null);
    assert.equal(await verifyOwnerStatement(domain,signed(body,domain,input.json.replace('{','{"revision":2,'))),null);
    assert.equal(await verifyOwnerStatement(domain,signed({...body,extra:'refused'})),null);
    assert.equal(await verifyOwnerStatement(domain,{...input,db:{rpc:async()=>({data:null})}}),null);
  }
});
test('an ordinary device message cannot approve even with a valid signature',async()=>{
  const body=ownerBody('drive-decision-v1','approve');
  const packet={device_id:device,statement_id:uuid(),expires_at:body.expires_at,op:'approve',task:body.task,args:{}};
  assert.equal(await applyDriveStatement(signed(packet,'lemma.drive-device.v1'),false),null);
  assert.equal(await applyDriveStatement(signed(packet,'lemma.drive-device.v1'),true),null);
  assert.equal(await applyDriveStatement(signed(body),false),null);
});
test('phone carrier operations use a separate device key and reject unknown fields',async()=>{
  const packet={device_id:device,statement_id:uuid(),expires_at:new Date(Date.now()+60000).toISOString(),
    op:'create',args:{title:'PhD',goal:'Plan without a browser'}};
  const input=signed(packet,'lemma.drive-device.v1');
  const rpc=input.db.rpc;
  input.db.rpc=async(name,args)=>{
    if(name==='drive_device_authority') return rpc(name,args);
    assert.equal(name,'drive_phone_action');
    assert.equal(args.p_statement.action,'create');
    assert.equal(args.p_statement.key_id,authority.keyId);
    return {data:{ref:'planning_task'}};
  };
  assert.deepEqual(await applyDriveStatement(input,false),{ref:'planning_task'});
  assert.equal(await applyDriveStatement(signed({...packet,args:{...packet.args,grant:'all'}},'lemma.drive-device.v1'),false),null);
});
test('Main invitation is signed phone-only and grants no input, output or delegation',async()=>{
  const empty={role:'main',inputs:[],output:null,reports_to:null};
  const packet={device_id:device,statement_id:uuid(),expires_at:new Date(Date.now()+60000).toISOString(),
    op:'invite',task:'task_fixture',args:empty};
  const input=signed(packet,'lemma.drive-device.v1'),rpc=input.db.rpc;
  const issued={invitation:'invite_fixture',expires_at:new Date(Date.now()+300000).toISOString()};
  input.db.rpc=async(name,args)=>{
    if(name==='drive_device_authority') return rpc(name,args);
    assert.equal(name,'drive_phone_workers');
    assert.deepEqual(args.p_statement.args,empty);
    return {data:issued};
  };
  assert.deepEqual(await applyDriveStatement(input,false),issued);
  assert.equal(await applyDriveStatement({...input,signature:''},false),null);
  for(const change of [{inputs:['file_ref']},{output:'derived'},{reports_to:'agent_ref'},{grant:'read'},{inputs:undefined}])
    assert.equal(await applyDriveStatement(signed({...packet,args:{...empty,...change}},'lemma.drive-device.v1'),false),null);
});
test('MCP exposes only proposal and returns no URL, owner operation or storage capability',async()=>{
  const task='task_fixture', client={owner:caller.p_owner,client:uuid(),session:uuid(),expiresAt:Math.floor(Date.now()/1000)+60};
  const db={async rpc(name,args){
    if(name==='drive_task_member') return {data:{kind:'participant',ref:'main_fixture',task,role:'main',display_name:'Main',
      host_capabilities:[],state:'active',epoch:1,joined:new Date().toISOString()}};
    assert.equal(name,'drive_task_request');
    assert.equal(args.p_tier,'screen_lock');
    return {data:{ref:'request_fixture',revision:1,digest:'c'.repeat(64),upload_url:'redacted'}};
  }};
  const service=driveDecisions(db,client,signal);
  assert.deepEqual(Object.keys(service),['proposeUse']);
  assert.deepEqual(await service.proposeUse(task,fixtures.valid[0].binding),
    {ref:'request_fixture',revision:1,digest:'c'.repeat(64)});
  await assert.rejects(service.proposeUse(task,{...fixtures.valid[0].binding,site:'https://fixture.invalid/path'}));
});

test('signed device tab classifications reach live policy while altered, unsigned and malformed snapshots fail',async()=>{
  const {default:snapshots}=await import('../../../contracts/v2/drive-tab-snapshot.fixtures.json',{with:{type:'json'}});
  const {default:definition}=await import('../../../contracts/v2/drive-tab-snapshot.schema.json',{with:{type:'json'}});
  const validate=new Ajv2020({strict:true}).compile(definition);
  const packet=snapshot=>({device_id:device,statement_id:uuid(),expires_at:new Date(Date.now()+60000).toISOString(),
    op:'tab',task:'task_fixture',args:{generation:1,tab_ref:'tab_fixture',snapshot}});
  let accepted=0;
  for(const snapshot of snapshots.valid){
    assert.ok(validate(snapshot),JSON.stringify(validate.errors));
    const input=signed(packet(snapshot),'lemma.drive-device.v1');
    const rpc=input.db.rpc;
    input.db.rpc=async(name,args)=>{
      if(name==='drive_device_authority') return rpc(name,args);
      assert.equal(name,'drive_phone_action');
      assert.equal(args.p_statement.action,'tab');
      assert.equal(args.p_statement.key_id,authority.keyId);
      assert.deepEqual(args.p_statement.args.snapshot,snapshot);
      accepted++;
      return {data:true};
    };
    assert.equal(await applyDriveStatement(input,false),true);
    assert.equal(await applyDriveStatement({...input,signature:''},false),null);
    const changed=JSON.parse(input.json);
    changed.args.snapshot.policy_facts=snapshot.policy_facts?.length ? [] : ['payment'];
    assert.equal(await applyDriveStatement({...input,json:JSON.stringify(changed)},false),null);
  }
  assert.equal(accepted,snapshots.valid.length);
  for(const snapshot of snapshots.invalid){
    assert.equal(validate(snapshot),false);
    assert.equal(await applyDriveStatement(signed(packet(snapshot),'lemma.drive-device.v1'),false),null);
  }
  for(const frame of ['http://example.org','https://example.org/path','https://Example.org','another'])
    assert.equal(await applyDriveStatement(signed(packet({...snapshots.valid[0],frame}),'lemma.drive-device.v1'),false),null);
  const duplicate={...snapshots.valid[0],policy_facts:['order','order']};
  assert.equal(await applyDriveStatement(signed(packet(duplicate),'lemma.drive-device.v1'),false),null);
});

test('a clarification is forwarded by the enrolled device only with the signed answer and question UUID',async()=>{
  const packet={device_id:device,statement_id:uuid(),expires_at:new Date(Date.now()+60000).toISOString(),
    op:'say',task:'task_fixture',args:{text:'Yes',answer_to:uuid(),to:[]}};
  const input=signed(packet,'lemma.drive-device.v1');
  const rpc=input.db.rpc;
  input.db.rpc=async(name,args)=>{
    if(name==='drive_device_authority') return rpc(name,args);
    assert.equal(name,'drive_phone_action');
    assert.deepEqual(args.p_statement.args,{body:{kind:'answer',text:'Yes',answer_to:packet.args.answer_to},to:[]});
    return {data:{state:'preview'}};
  };
  assert.deepEqual(await applyDriveStatement(input,false),{state:'preview'});
  for(const change of [{text:'No'},{answer_to:uuid()}]){
    const json=JSON.stringify({...packet,args:{...packet.args,...change}});
    assert.equal(await applyDriveStatement({...input,json},false),null);
  }
});

test('a scope is a closed, single-participant approval signed over the exact version or HTTPS origin',async()=>{
  const domain='drive-participant-v1';
  const file={resource:'file',access:'upload',resource_ref:'file_fixture_1',file_version:1};
  const site={resource:'site',access:'read_page',resource_ref:uuid(),site:'https://apply.example.org:8443'};
  for(const scope of [file,{...file,access:'read'},site]){
    const body={...ownerBody(domain,'grant_scope'),scope};
    const input=signed(body);
    assert.deepEqual(await verifyOwnerStatement(domain,input),body);
    assert.equal(await verifyOwnerStatement(domain,{...input,signature:''}),null);
    const tamper={...scope,...(scope===site?{site:'https://fees.example.org:8443'}:{file_version:2})};
    assert.equal(await verifyOwnerStatement(domain,{...input,json:JSON.stringify({...body,scope:tamper})}),null);
    assert.equal(await verifyOwnerStatement(domain,signed({...body,action:'confirm'})),null);
    assert.equal(await verifyOwnerStatement('drive-decision-v1',signed({...body,domain:'drive-decision-v1'})),null);
  }
  for(const scope of [undefined,null,{...file,file_version:0},{...file,access:'offer'},{...file,expires:'tomorrow'},
    {...site,resource_ref:'tab_1234'},{...site,access:'read'},{...site,site:'https://example.org:443'},
    {...site,site:'https://example.org/path'},{...site,site:'http://example.org'},{...site,site:'https://a@fake.org'}]){
    assert.equal(await verifyOwnerStatement(domain,signed({...ownerBody(domain,'grant_scope'),scope})),null);
  }
});

test('session lifecycle rejects caller fields, wrong generations and non-session refs',async()=>{
  const packet={device_id:device,statement_id:uuid(),task:'task_fixture_1',expires_at:new Date(Date.now()+60000).toISOString()};
  for(const op of ['session_start','session_end']){
    const valid={generation:1,browser_session_ref:uuid()};
    for(const args of [{...valid,owner:true},{...valid,generation:-1},{...valid,browser_session_ref:'t1'},
      {...valid,scope:{}},{generation:1},{browser_session_ref:uuid()}]){
      assert.equal(await applyDriveStatement(signed({...packet,op,args},'lemma.drive-device.v1'),false),null);
    }
  }
});

test('a signed helper file revocation can withdraw one read on the exact version only',async()=>{
  const domain='drive-participant-v1';
  const scope={resource:'file',access:'read',resource_ref:'file_fixture_1',file_version:1};
  const body={...ownerBody(domain,'revoke_file_read'),scope};
  const packet=signed(body);
  assert.deepEqual(await verifyOwnerStatement(domain,packet),body);
  assert.equal(await verifyOwnerStatement(domain,{...packet,json:JSON.stringify({...body,
    scope:{...scope,file_version:2}})}),null);
  for (const invalid of [{...scope,access:'upload'},{...scope,file_version:0},{...scope,other:'all'},
    {resource:'site',access:'read_page',resource_ref:uuid(),site:'https://example.org'}]) {
    assert.equal(await verifyOwnerStatement(domain,signed({...body,scope:invalid})),null);
  }
});
