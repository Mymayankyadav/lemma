import assert from 'node:assert/strict';
import {createHash,ECDH,generateKeyPairSync,sign} from 'node:crypto';
import test from 'node:test';
import {readBrowserWithSiteAccess,relayBrowser,requestBrowserSite} from '../../../supabase/functions/mcp/browser-relay.ts';
import {verifyPhoneResult} from '../../../supabase/functions/mcp/life-device-result.ts';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';

const issuer = 'https://gateway.fixture.invalid/auth/v1';
const resource = 'https://gateway.fixture.invalid/functions/v1/mcp/life';
const owner = '63000000-0000-4000-8000-000000000001';
const client = '63000000-0000-4000-8000-000000000002';
const authSession = '63000000-0000-4000-8000-000000000003';
const device = '63000000-0000-4000-8000-000000000004';
const commandId = '63000000-0000-4000-8000-000000000005';
const approvalEnrollmentId = '63000000-0000-4000-8000-000000000006';
const session = '63000000-0000-4000-8000-000000000007';
const request_id = '63000000-0000-4000-8000-000000000008';
const defaultsRevision = 'a'.repeat(64);
const now = Math.floor(Date.now()/1_000);
const timestamp = seconds => new Date(seconds*1_000).toISOString().replace('.000','');
const args = {session,request_id,origin:'https://papers.fixture.invalid:8443',level:'everyday',reason:'Read the paper I mentioned.'};
const {session:_,...commandArgs} = args;
const pending = {request_id,status:'pending'};
const neverAsk = {request_id,status:'refused',reason:'never-ask'};
const siteCommand = {kind:'site-access-request',protocol_version:2,command_id:commandId,device_id:device,session_id:session,
  issued_at:timestamp(now-25),expires_at:timestamp(now+95),correlation_id:request_id,args:commandArgs};

function phoneKey() {
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki = pair.publicKey.export({format:'der',type:'spki'});
  return {
    keyId:createHash('sha256').update(spki).digest('hex'),
    publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed'),
    sign:bytes => sign('sha256',bytes,pair.privateKey).toString('base64'),
  };
}

function resultEnvelope(command,result) {
  const fields = {protocol_version:command.protocol_version,command_id:command.command_id,completed_at:timestamp(now)};
  return command.protocol_version === 1 ? {...fields,outcome:'done',payload:result} : {...fields,result};
}

function signResult(command,key,json) {
  const uuidBytes = id => Buffer.from(id.replaceAll('-',''),'hex');
  const payload = Buffer.concat([
    Buffer.from('lemma.device-result.v1\0','ascii'),uuidBytes(owner),uuidBytes(command.device_id),uuidBytes(command.command_id),
    Buffer.of(command.session_id ? 1 : 0),...(command.session_id ? [uuidBytes(command.session_id)] : []),
    createHash('sha256').update(json).digest(),
  ]);
  const header = Buffer.of(1,1,0,0,0,0);
  header.writeUInt32BE(payload.length,2);
  return key.sign(Buffer.concat([Buffer.from('lemma.a5.local\0','ascii'),header,payload]));
}

function call(profile,name,arguments_) {
  const version = '2026-07-28';
  return serveLife(new Request(resource,{method:'POST',headers:{'Content-Type':'application/json',
    Accept:'application/json, text/event-stream',Authorization:'Bearer a.b.c','Mcp-Method':'tools/call','Mcp-Name':name,
    'MCP-Protocol-Version':version},body:JSON.stringify({jsonrpc:'2.0',id:71,method:'tools/call',params:{name,arguments:arguments_,
      _meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientCapabilities':{}},
    }})}),profile).then(response => response.json());
}

function lifeProfile(db) {
  return {
    enabled:true,issuer,resource,
    verify:async () => ({iss:issuer,sub:owner,client_id:client,session_id:authSession,exp:now+300,
      aud:'authenticated',role:'authenticated',is_anonymous:false}),
    registered:async () => true,
    admit:async (_caller,_key,_operation,valid) => valid ? 'allowed' : 'invalid_arguments',
    recordDenial:async () => true,
    call:(caller,key,tool,toolArgs,signal) => tool === 'browser_request_site' ? requestBrowserSite(db,caller,key,toolArgs,signal) :
      readBrowserWithSiteAccess(db,caller,key,toolArgs,signal),
  };
}

test('site requests relay by request ID and return a signed never-ask answer on the next browser read or repeat', async () => {
  const phone = phoneKey();
  const readCommand = {...siteCommand,command_id:client,protocol_version:1,kind:'next',args:{}};
  const readPayload = {kind:'ack'};
  const calls = [], auditKeys = new Set();
  let answer = pending;
  let deliveries = 0;
  const db = {async rpc(name,rpcArgs) {
    calls.push(name);
    assert.equal(rpcArgs.p_owner,owner);
    if (name === 'life_site_access_request') {
      assert.equal(rpcArgs.p_session,session);
      assert.equal(rpcArgs.p_oauth_client,client);
      assert.equal(rpcArgs.p_auth_session,authSession);
      assert.equal(rpcArgs.p_expires_at,now+300);
      assert.equal(rpcArgs.p_request_id,request_id);
      assert.deepEqual(rpcArgs.p_args,{origin:args.origin,level:args.level,reason:args.reason});
      auditKeys.add(rpcArgs.p_request_key);
      return {data:{value:answer},error:null};
    }
    if (name === 'life_browser_begin') {
      assert.equal(rpcArgs.p_session,session);
      return {data:{command:readCommand},error:null};
    }
    if (name === 'life_browser_poll') return {data:{state:'result',result:{protocol_version:1,command_id:client,
      completed_at:timestamp(now),outcome:'done',payload:readPayload}},error:null};
    if (name === 'life_browser_release') {
      assert.equal(rpcArgs.p_valid,true);
      return {data:{value:{status:'done',payload:readPayload}},error:null};
    }
    assert.equal(name,'life_site_access_answers');
    assert.equal(rpcArgs.p_session,session);
    assert.equal(rpcArgs.p_auth_session,authSession);
    return {data:{answers:deliveries++ === 0 ? [answer] : []},error:null};
  }};
  const profile = lifeProfile(db);
  for (let repeat = 0; repeat < 2; repeat++) {
    const reply = await call(profile,'browser_request_site',args);
    assert.deepEqual(reply.result.structuredContent,pending);
  }

  const json = JSON.stringify(resultEnvelope(siteCommand,neverAsk));
  const verified = await verifyPhoneResult(owner,{...phone,command:siteCommand},json,signResult(siteCommand,phone,json));
  assert.equal(verified?.outcome,'refused');
  answer = verified.payload;
  const read = await call(profile,'browser_read',{op:'next',session});
  assert.deepEqual(read.result.structuredContent,{status:'done',payload:readPayload,untrusted:true,site_access:[neverAsk]});
  const after = await call(profile,'browser_read',{op:'next',session});
  assert.deepEqual(after.result.structuredContent,{status:'done',payload:readPayload,untrusted:true});
  const repeat = await call(profile,'browser_request_site',args);
  assert.deepEqual(repeat.result.structuredContent,neverAsk);
  assert.equal(auditKeys.size,3);
  assert.deepEqual(calls,['life_site_access_request','life_site_access_request',
    'life_browser_begin','life_browser_poll','life_browser_release','life_site_access_answers',
    'life_browser_begin','life_browser_poll','life_browser_release','life_site_access_answers','life_site_access_request']);
});

test('the MCP tool only sends the exact origin, supported access level and bounded reason to the phone', async () => {
  const profile = lifeProfile({rpc:() => assert.fail('Invalid input dispatched to the database')});
  for (const patch of [
    {origin:'http://papers.fixture.invalid'},{origin:'https://Papers.fixture.invalid'},
    {origin:'https://papers.fixture.invalid/path'},{origin:'https://papers.fixture.invalid:443'},
    {origin:'https://papers.fixture.invalid\n'},{origin:'https://papers.fixture.invalid:65536'},
    {reason:'🧪'.repeat(281)},{level:'transaction'},{request_id:'arbitrary'},
    {grant_id:'owner-issued'},{session:undefined},
  ]) {
    const reply = await call(profile,'browser_request_site',{...args,...patch});
    assert.equal(reply.result?.structuredContent.code,'invalid_arguments',JSON.stringify(patch));
  }
});

test('a next read still returns an audited public answer when the phone cannot answer the ordinary read', async () => {
  const grant = {request_id,status:'granted',grant_id:'grant-fixture',level:'read-only',duration:'session'};
  let answer = grant;
  const db = {async rpc(name) {
    if (name === 'life_browser_begin') return {data:{code:'needs_phone'},error:null};
    assert.equal(name,'life_site_access_answers');
    return {data:{answers:[answer]},error:null};
  }};
  const profile = lifeProfile(db);
  const read = () => call(profile,'browser_read',{op:'next',session});
  const {result} = await read();
  assert.equal(result.structuredContent.code,'needs_phone');
  assert.deepEqual(result.structuredContent.site_access,[grant]);

  answer = {...grant,proof:{statement:'signed private audit evidence'}};
  const malformed = await read();
  assert.equal(malformed.result.structuredContent.code,'needs_phone');
  assert.equal(Object.hasOwn(malformed.result.structuredContent,'site_access'),false);
});

test('a grant needs both enrolled B27 signatures over the exact claims and a signed A5 reply', async () => {
  const phone = phoneKey(), rules = phoneKey(), approval = phoneKey();
  const siteGrant = {rulesPublicKey:rules.publicKey,rulesKeyId:rules.keyId,approvalPublicKey:approval.publicKey,
    approvalKeyId:approval.keyId,approvalEnrollmentId,defaultsRevision};
  const authority = {...phone,command:siteCommand,siteGrant};
  const result = {request_id,status:'granted',grant_id:'grant-fixture',level:'read-only',duration:'session'};
  const claims = ['org.lemma.browser.rules/site-grant/v1',result.grant_id,owner,device,args.origin,
    'reference','session',session,String(now-5),String(now+300),defaultsRevision];
  function proof(lines = claims, key = approval) {
    const statement = lines.join('\n')+'\n';
    return {statement,signature_base64:rules.sign(Buffer.from(statement,'ascii')),
      passkey_signature_base64:key.sign(Buffer.from(`org.lemma.browser.rules/site-grant-approval/v1\n${key.keyId}\n${statement}`,'ascii')),
      approval_key_id:key.keyId};
  }
  function verify(result, pin = authority) {
    const json = JSON.stringify(resultEnvelope(siteCommand,result));
    return verifyPhoneResult(owner,pin,json,signResult(siteCommand,phone,json));
  }
  const granted = {...result,proof:proof()};
  const verified = await verify(granted);
  assert.equal(verified?.outcome,'done');
  assert.deepEqual(verified?.payload,{...granted,_site_grant_authority:{rulesKeyId:rules.keyId,approvalKeyId:approval.keyId,approvalEnrollmentId}});

  const permanent = claims.with(5,'general').with(6,'until-revoked').with(7,'').with(9,'253402300799');
  assert.equal((await verify({...result,level:'everyday',duration:'until-revoked',proof:proof(permanent)}))?.outcome,'done');

  for (const [position,wrong] of [[1,'other-id'],[2,client],[3,client],[4,'https://another.fixture.invalid:8443'],
    [5,'transaction'],[6,'until-revoked'],[7,client],[8,String(now-26)],[8,String(now+1)],[9,String(now)],
    [9,String(now+86_401)],[10,'b'.repeat(64)]]) {
    assert.equal(await verify({...result,proof:proof(claims.with(position,wrong))}),null,`statement line ${position+1}`);
  }
  for (const invalid of [
    {...result,proof:undefined},
    {...granted,proof:{...granted.proof,passkey_signature_base64:granted.proof.signature_base64}},
    {...granted,proof:{...granted.proof,signature_base64:granted.proof.passkey_signature_base64}},
    {...granted,proof:{...granted.proof,passkey_signature_base64:undefined}},
    {...granted,request_id:client},
    {...granted,_site_grant_authority:{rulesKeyId:rules.keyId,approvalKeyId:approval.keyId,approvalEnrollmentId}},
    pending,
  ]) assert.equal(await verify(invalid),null);
  assert.equal(await verify(granted,{...authority,siteGrant:undefined}),null);
  assert.equal(await verify({...result,proof:proof(claims,rules)},{...authority,siteGrant:{...siteGrant,
    approvalKeyId:rules.keyId,approvalPublicKey:rules.publicKey}}),null);

  const exact = JSON.stringify(resultEnvelope(siteCommand,granted));
  const duplicate = exact.replace('"proof":{','"proof":{"approval_key_\\u0069d":"'+approval.keyId+'",');
  assert.deepEqual(JSON.parse(duplicate),JSON.parse(exact));
  assert.equal(await verifyPhoneResult(owner,authority,duplicate,signResult(siteCommand,phone,duplicate)),null);
  assert.equal(await verifyPhoneResult(owner,authority,exact,signResult(siteCommand,rules,exact)),null);
});

test('a signed phone revocation acknowledgement is bound to its sessionless command and operation ID', async () => {
  const phone = phoneKey();
  const operation_id = request_id;
  const {session_id:_,...wire} = siteCommand;
  const command = {...wire,protocol_version:1,kind:'site-access-revoke',args:{operation_id,target:{kind:'grant',grant_id:'grant-fixture'},revoked_from:'ipad'}};
  async function verify(result) {
    const json = JSON.stringify(resultEnvelope(command,result));
    return verifyPhoneResult(owner,{...phone,command},json,signResult(command,phone,json));
  }
  const revoked = {operation_id,status:'revoked'};
  const verified = await verify(revoked);
  assert.equal(verified?.outcome,'done');
  assert.deepEqual(verified?.payload,revoked);
  assert.equal(await verify({...revoked,operation_id:client}),null);
  assert.equal(await verify({...revoked,status:'revoking'}),null);
  assert.equal(await verify(neverAsk),null);
  const {payload,outcome: _done,...envelope} = resultEnvelope(command,revoked);
  for (const body of [{...envelope,protocol_version:2,result:payload},{...envelope,outcome:'refused',payload}]) {
    const json = JSON.stringify(body);
    assert.equal(await verifyPhoneResult(owner,{...phone,command},json,signResult(command,phone,json)),null);
  }
});

test('ordinary browser step refusals carry the exact B27 reason that makes a site request eligible', async () => {
  const phone = phoneKey();
  const command = {...siteCommand,protocol_version:1,kind:'act',args:{snapshot_ref:'snapshot-fixture',steps:[{kind:'scroll',direction:'down',viewport_steps:1}]}};
  for (const reason of ['notListed','neverAsk','grantInvalid']) {
    const body = {protocol_version:1,command_id:commandId,completed_at:timestamp(now),outcome:'refused',
      payload:{code:'denied',site_refusal:{origin:args.origin,reason}}};
    const exact = JSON.stringify(body);
    const verified = await verifyPhoneResult(owner,{...phone,command},exact,signResult(command,phone,exact));
    assert.equal(verified?.outcome,'refused');
    const db = {async rpc(name,rpcArgs) {
      if (name === 'life_browser_begin') return {data:{command},error:null};
      if (name === 'life_browser_poll') return {data:{state:'result',result:body},error:null};
      assert.equal(name,'life_browser_release');
      assert.equal(rpcArgs.p_valid,true);
      return {data:{code:'refused',details:{payload:verified.payload,untrusted:true}},error:null};
    }};
    const response = await relayBrowser(db,{owner,client,session:authSession,expiresAt:now+300},request_id,
      'browser_act',{session,steps:[{scroll:'down'}]},new AbortController().signal);
    assert.deepEqual(response.details.payload.site_refusal,{origin:args.origin,reason});
  }
});

test('a signed phone inventory mirrors installed sites and older local approvals without an MCP request', async () => {
  const phone = phoneKey(), rules = phoneKey(), approval = phoneKey();
  const {session_id:_,...wire} = siteCommand;
  const command = {...wire,protocol_version:1,kind:'site-access-list',args:{}};
  const siteGrant = {rulesPublicKey:rules.publicKey,rulesKeyId:rules.keyId,approvalPublicKey:approval.publicKey,
    approvalKeyId:approval.keyId,approvalEnrollmentId,defaultsRevision};
  const authority = {...phone,command,siteGrant,siteInventory:{rulesKeyId:rules.keyId,defaultsRevision}};
  const claims = ['org.lemma.browser.rules/site-grant/v1','local-grant',owner,device,args.origin,
    'general','session','local-drive-session',String(now-60),String(now+300),defaultsRevision];
  const proof = (lines = claims) => {
    const statement = lines.join('\n')+'\n';
    return {statement,signature_base64:rules.sign(Buffer.from(statement)),approval_key_id:approval.keyId,
      passkey_signature_base64:approval.sign(Buffer.from(`org.lemma.browser.rules/site-grant-approval/v1\n${approval.keyId}\n${statement}`))};
  };
  const grant = {origin:args.origin,grant_id:'local-grant',level:'everyday',duration:'session',proof:proof()};
  const snapshot = {defaults_revision:defaultsRevision,installed:[{origin:'https://installed.fixture.invalid',level:'transaction',
    since:timestamp(now-3600)}],grants:[grant]};
  async function verify(result, pin = authority, key = phone) {
    const exact = JSON.stringify(resultEnvelope(command,result));
    return verifyPhoneResult(owner,pin,exact,signResult(command,key,exact));
  }
  const accepted = await verify(snapshot);
  assert.equal(accepted?.outcome,'done');
  assert.deepEqual(accepted.payload.installed,snapshot.installed);
  assert.equal(accepted.payload.grants[0].proof.statement,grant.proof.statement);
  assert.deepEqual(accepted.payload._site_inventory_authority,authority.siteInventory);
  assert.equal(accepted.payload.grants[0]._site_grant_authority.approvalEnrollmentId,approvalEnrollmentId);
  assert.equal((await verify({...snapshot,grants:[]},{...authority,siteGrant:null}))?.outcome,'done',
    'installed inventory requires the phone signature and rules pin but no approval key when it has no grants');
  for (const result of [
    {...snapshot,defaults_revision:'b'.repeat(64)},
    {...snapshot,installed:[...snapshot.installed,{...snapshot.installed[0],level:'everyday'}]},
    {...snapshot,grants:[grant,{...grant,origin:'https://another.fixture.invalid'}]},
    {...snapshot,grants:[{...grant,proof:proof(claims.with(2,client))}]},
    {...snapshot,grants:[{...grant,proof:proof(claims.with(3,client))}]},
    {...snapshot,grants:[{...grant,proof:proof(claims.with(10,'b'.repeat(64)))}]},
    {...snapshot,grants:[{...grant,proof:proof(claims.with(9,String(now)))}]},
    {...snapshot,grants:[{...grant,proof:{...grant.proof,passkey_signature_base64:grant.proof.signature_base64}}]},
    {...snapshot,_site_inventory_authority:authority.siteInventory},
  ]) assert.equal(await verify(result),null);
  assert.equal(await verify(snapshot,{...authority,siteInventory:null}),null);
  assert.equal(await verify(snapshot,authority,rules),null);
});

test('site refusals preserve signed ordered step outcomes through both complete and interrupted batch replies', async () => {
  const phone = phoneKey();
  const command = {...siteCommand,protocol_version:1,kind:'act',args:{snapshot_ref:'batch-fixture',steps:[
    {kind:'scroll',direction:'down',viewport_steps:1},{kind:'scroll',direction:'up',viewport_steps:1}]}};
  const results = [{step_index:0,outcome:'applied'},{step_index:1,outcome:'refused',code:'denied'}];
  const site_refusal = {origin:args.origin,reason:'notListed'};
  const check = async (outcome,payload,commands = command) => {
    const body = {protocol_version:1,command_id:commandId,completed_at:timestamp(now),outcome,payload};
    const exact = JSON.stringify(body);
    return verifyPhoneResult(owner,{...phone,command:commands},exact,signResult(commands,phone,exact));
  };
  for (const [outcome,payload] of [
    ['done',{kind:'steps',results,site_refusal}],
    ['refused',{code:'denied',results,site_refusal}],
    ['refused',{code:'denied',results:results.slice(0,1),site_refusal}],
  ]) {
    const verified = await check(outcome,payload);
    assert.equal(verified?.outcome,outcome);
    assert.deepEqual(verified.payload.results,payload.results);
    const body = {protocol_version:1,command_id:commandId,completed_at:timestamp(now),outcome,payload};
    const db = {async rpc(name,rpcArgs) {
      if (name === 'life_browser_begin') return {data:{command},error:null};
      if (name === 'life_browser_poll') return {data:{state:'result',result:body},error:null};
      assert.equal(name,'life_browser_release');
      assert.equal(rpcArgs.p_valid,true);
      return {data:outcome === 'done' ? {value:{status:outcome,payload:verified.payload}} :
        {code:outcome,details:{payload:verified.payload}},error:null};
    }};
    const response = await relayBrowser(db,{owner,client,session:authSession,expiresAt:now+300},request_id,'browser_act',
      {session,steps:[{scroll:'down'},{scroll:'up'}]},new AbortController().signal);
    const forwarded = 'value' in response ? response.value.payload : response.details.payload;
    assert.deepEqual(forwarded.results,payload.results);
    assert.deepEqual(forwarded.site_refusal,site_refusal);
  }
  for (const invalid of [results.toReversed(),[results[0],results[0]],results.concat({step_index:2,outcome:'applied'})]) {
    assert.equal(await check('refused',{code:'denied',results:invalid,site_refusal}),null);
  }
  assert.equal(await check('done',{kind:'steps',results:results.slice(0,1),site_refusal}),null);
  assert.equal(await check('refused',{code:'denied',results,site_refusal},{...command,kind:'next',args:{}}),null);
});
