import assert from 'node:assert/strict';
import {createHash,ECDH,generateKeyPairSync,sign} from 'node:crypto';
import test from 'node:test';
import {readCobrowse} from '../../../supabase/functions/mcp/life-cobrowse.ts';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {signedPrivateAnswer} from '../../../supabase/functions/mcp/life-device-cobrowse.ts';
import {storeSignedCobrowseUpload} from '../../../supabase/functions/mcp/life-device-cobrowse.ts';
import {deviceStatementFrame} from '../../../supabase/functions/mcp/life-device-signature.ts';
import {owner,client,device,authSession,session,captureId,textCapture,imageCapture,jpeg,jpegBase64} from './cobrowse-fixture.mjs';

const caller = {p_owner:owner,p_auth_session:authSession};
const signal = new AbortController().signal;
const id = '50000000-0000-4000-8000-000000000005';
const sent_at = '2026-12-08T10:00:00Z';
const tab_ref = textCapture.tab_ref;
const base = {protocol_version:2,sent:true,private:true,session_id:session,device_id:device,generation:5,
  attachment_version:2,tab_ref,sent_at};
const message = {...base,kind:'owner_message',id,message:{text:'Private example',capture_ids:[]}};
const {privateKey,publicKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const spki = publicKey.export({type:'spki',format:'der'});
const authority = {keyId:createHash('sha256').update(spki).digest('hex'),
  publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed')};

function send(db,wire,requestId = id,signingId = requestId) {
  const exact = JSON.stringify(wire);
  const digest = Uint8Array.from(createHash('sha256').update(exact).digest());
  const frame = deviceStatementFrame('lemma.cobrowse-upload.v2\0',owner,device,signingId,session,digest);
  return storeSignedCobrowseUpload(db,caller,exact,sign('sha256',frame,privateKey).toString('base64'),signal);
}

function fixture({fail = false} = {}) {
  const calls = [];
  const db = {
    async rpc(name,args) {
      calls.push([name,args]);
      if (name === 'life_cobrowse_upload_authority') return {data:authority,error:null};
      if (fail) return {data:null,error:{code:'PGRST202'}};
      if (name === 'private_companion_put') return {data:true,error:null};
      if (name === 'private_companion_close') return {data:1,error:null};
      assert.fail('Unexpected RPC: '+name);
    },
    storage:{from() {assert.fail('Private content must not access storage');}},
  };
  return {db,calls};
}

test('signed Private messages reach only the live-store RPC, and missing RPC refuses', async () => {
  const {db,calls} = fixture();
  assert.deepEqual(await send(db,message),{status:204});
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority','private_companion_put']);
  const args = calls[1][1];
  assert.deepEqual(args.p_payload,{sent_at,site_domain:null,content:message.message});
  assert.equal(args.p_tab_ref,tab_ref);
  assert.equal(args.p_id,id);
  assert.equal(args.p_generation,5);
  assert.equal(args.p_key,authority.keyId);
  assert.match(args.p_result_sha256,/^\\x[0-9a-f]{64}$/u);
  assert.equal(args.p_image,null);
  const missing = fixture({fail:true});
  assert.deepEqual(await send(missing.db,message),{status:409});
  assert.deepEqual(missing.calls.map(([name])=>name),['life_cobrowse_upload_authority','private_companion_put']);
});

test('private captures send checked JPEG bytes directly to the RPC, never a storage reference', async () => {
  const {blob: _blob,...image} = imageCapture.image;
  const capture = {...imageCapture,private:true,image};
  const site_domain = 'example.invalid';
  const wire = {...base,site_domain,kind:'capture',capture,image_base64:jpegBase64};
  const {db,calls} = fixture();
  assert.deepEqual(await send(db,wire,captureId),{status:204});
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority','private_companion_put']);
  assert.equal(calls[1][1].p_image,'\\x'+jpeg.toString('hex'));
  assert.equal(Object.hasOwn(calls[1][1].p_payload.content.image,'blob'),false);
  for (const patch of [
    {capture:{...capture,image:{...image,bytes:1_000_001}},image_base64:Buffer.alloc(1_000_001).toString('base64')},
    {capture:{...capture,image:imageCapture.image}},
    {image_base64:Buffer.alloc(jpeg.length).toString('base64')},
  ]) {
    const denied = fixture();
    assert.deepEqual(await send(denied.db,{...wire,...patch},captureId),{status:400});
    assert.ok(denied.calls.every(([name])=>name === 'life_cobrowse_upload_authority'));
  }
});

test('private envelopes are closed and exact-signature checked; close is isolated from durable RPCs', async () => {
  const {db,calls} = fixture();
  const tabs = [{tab_ref:'personal-one',title:'Personal example',origin:'https://example.invalid',active:true}];
  for (const patch of [{kind:'unknown'},{extra:true},{tab_ref:null},{sent_at:'yesterday'},
    {message:{...message.message,extra:true}},{site_domain:'example.invalid/path'},
    {message:{...message.message,answer_to:id}}, {message:{...message.message,tabs}},
    {message:{...message.message,answer_to:id,tabs}}]) {
    assert.deepEqual(await send(db,{...message,...patch}),{status:400});
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(await send(db,message,id,captureId),{status:400});
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority']);
  calls.length = 0;
  for (const ref of [tab_ref,null]) {
    const {tab_ref:_tab,...context} = base;
    const close = {...context,...(ref !== null && {tab_ref:ref}),kind:'private_close',id};
    assert.deepEqual(await send(db,close),{status:204});
    assert.equal(calls.at(-1)[0],'private_companion_close');
    assert.equal(calls.at(-1)[1].p_tab_ref,ref);
  }
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority','private_companion_close',
    'life_cobrowse_upload_authority','private_companion_close']);
});

test('ordinary owner message retains the original signed RPC and payload', async () => {
  const {tab_ref:_tab,sent_at:_at,...ordinary} = message;
  const calls = [];
  const db = {async rpc(name,args) {
    calls.push([name,args]);
    if (name === 'life_cobrowse_upload_authority') return {data:authority,error:null};
    assert.equal(name,'life_cobrowse_record_owner_message');
    assert.deepEqual(args.p_payload,message.message);
    return {data:true,error:null};
  }};
  assert.deepEqual(await send(db,{...ordinary,private:false}),{status:204});
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority','life_cobrowse_record_owner_message']);
});

test('private hand-off stays in the private RPC and returns a disjoint code', async () => {
  const {db,calls} = fixture();
  const {attachment_version:_attachment,...unattached} = base;
  const wire = {...unattached,kind:'handoff_turn',turn:{
    turn_id:id,sent_at,question:'Private question',capture_ids:[],url:'',title:'',
  }};
  const result = await send(db,wire);
  assert.equal(result.status,200);
  assert.match(result.turn.code,/^[IO01][A-HJ-NP-Z2-9]{2}-[A-HJ-NP-Z2-9]{3}$/u);
  assert.equal(result.turn.state,'open');
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority','private_companion_put']);
  assert.equal(calls[1][1].p_payload.code,result.turn.code);
});

test('private read releases a JPEG as MCP image only after audited receipt; close removes it', async () => {
  const {blob: _blob,...image} = imageCapture.image;
  const capture = {...imageCapture,private:true,live_only:true,image};
  const oauth = {owner,client,session:authSession,expiresAt:2_000_000_000};
  const {promise:entered,resolve:started} = Promise.withResolvers();
  const {promise:commit,resolve:finish} = Promise.withResolvers();
  let present = true;
  const calls = [];
  const db = {async rpc(name,args) {
    calls.push(name);
    if (name === 'life_cobrowse_upload_authority') return {data:authority,error:null};
    if (name === 'private_companion_close') {present=false;return {data:1,error:null};}
    assert.equal(name,'private_companion_read');
    assert.equal(args.p_owner,owner);
    assert.equal(args.p_auth_session,authSession);
    assert.equal(args.p_oauth_client,client);
    assert.equal(args.p_op,'capture');
    assert.deepEqual(args.p_args,{capture_id:captureId});
    if (!present) return {data:{code:'refused'},error:null};
    started();
    await commit;
    return {data:{value:{private:true,live_only:true,capture},image_base64:jpegBase64},error:null};
  },storage:{from(){assert.fail('Private read must not open Storage');}}};
  const issuer = 'https://example.invalid/auth/v1';
  const resource = 'https://example.invalid/functions/v1/mcp/life';
  const read = () => serveLife(new Request(resource,{method:'POST',headers:{
    Authorization:'Bearer fixture.access.token','MCP-Protocol-Version':'2025-11-25','Content-Type':'application/json',
  },body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'browser_read',arguments:{op:'capture',capture_id:captureId}}})}),{
    enabled:true,issuer,resource,verify:async()=>({iss:issuer,sub:owner,client_id:client,session_id:authSession,
      exp:oauth.expiresAt,aud:'authenticated',role:'authenticated',is_anonymous:false}),
    registered:async()=>true,admit:async()=> 'allowed',recordDenial:async()=>true,
    call:(actor,key,_tool,args,abort)=>readCobrowse(db,actor,key,args,abort),
  });
  let resolved = false;
  const response = read().then(value=>{resolved=true;return value;});
  await entered;
  assert.equal(resolved,false);
  finish();
  const {result} = await (await response).json();
  assert.equal(result.structuredContent.private,true);
  assert.equal(result.structuredContent.live_only,true);
  assert.equal(result.structuredContent.notice,'Private tab: live only. Lemma keeps none of this.');
  assert.deepEqual(result.content[1],{type:'image',mimeType:'image/jpeg',data:jpegBase64});
  assert.equal(JSON.stringify(result.structuredContent).includes(jpegBase64),false);
  assert.deepEqual(await send(db,{...base,kind:'private_close',id}),{status:204});
  const {result:after} = await (await read()).json();
  assert.equal(after.structuredContent.code,'refused');
  assert.equal(after.structuredContent.capture,undefined);
  assert.deepEqual(calls,['private_companion_read','life_cobrowse_upload_authority','private_companion_close','private_companion_read']);
});

test('mixed turn pages retain the signed capture order across a Personal/Private boundary and report expiry', async () => {
  const oauth = {owner,client,session:authSession,expiresAt:2_000_000_000};
  const privateCapture = {...textCapture,private:true,live_only:true};
  const personalCapture = {...textCapture,capture_id:id};
  const secondPersonal = {...textCapture,capture_id:'60000000-0000-4000-8000-000000000006'};
  const secondPrivate = {...privateCapture,capture_id:'70000000-0000-4000-8000-000000000007'};
  const lastPrivate = {...privateCapture,capture_id:'80000000-0000-4000-8000-000000000008'};
  const cursor = '9026-12-08T10:00:00.000004Z';
  const end = '9026-12-08T10:00:00.000005Z';
  let expired = false;
  const calls = [];
  const db = {async rpc(name,args) {
    assert.equal(name,'private_companion_read');
    assert.equal(args.p_op,'captures');
    calls.push(args.p_args);
    const next = args.p_args.since === cursor;
    return {data:{value:{private:true,live_only:true,captures:next
      ? [expired ? {capture_id:lastPrivate.capture_id,private:true,live_only:true,gone:true} : lastPrivate]
      : [personalCapture,privateCapture,secondPrivate,secondPersonal],
      messages:[],since:next ? end : cursor,has_more:!next}},error:null};
  },storage:{from(){assert.fail('Turn lists must never open Storage');}}};
  const first = await readCobrowse(db,oauth,id,{op:'captures',since:'9026-12-08T10:00:00.000000Z'},signal);
  assert.deepEqual(first.value.captures,[personalCapture,privateCapture,secondPrivate,secondPersonal]);
  assert.equal(first.value.since,cursor);
  assert.equal(first.value.has_more,true);
  const live = await readCobrowse(db,oauth,id,{op:'captures',since:cursor},signal);
  assert.deepEqual(live.value.captures,[lastPrivate]);
  assert.equal(live.value.since,end);
  expired = true;
  const gone = await readCobrowse(db,oauth,id,{op:'captures',since:cursor},signal);
  assert.deepEqual(gone.value.captures,[{capture_id:lastPrivate.capture_id,private:true,live_only:true,gone:true}]);
  assert.equal(gone.value.since,end);
  assert.equal(gone.value.has_more,false);
  assert.deepEqual(calls,[{since:'9026-12-08T10:00:00.000000Z'},{since:cursor},{since:cursor}]);
});

test('missing Private RPC fails closed without legacy read or Storage', async () => {
  const oauth = {owner,client,session:authSession,expiresAt:2_000_000_000};
  for (const args of [{op:'capture',capture_id:captureId},{op:'captures'},{op:'turn',code:'IAA-AAA'}]) {
    const db = {async rpc(name) {
      assert.equal(name,'private_companion_read');
      return {data:null,error:{code:'PGRST202'}};
    },storage:{from(){assert.fail('Missing RPC must not open Storage');}}};
    assert.deepEqual(await readCobrowse(db,oauth,id,args,signal),{code:'refused'});
  }
});


test('ordinary attached list combines Personal and live Private, then resumes Personal pagination', async () => {
  const oauth = {owner,client,session:authSession,expiresAt:2_000_000_000};
  const firstSince = '2026-12-08T10:00:01.000000Z';
  const nextSince = '2026-12-08T10:00:02.000000Z';
  const personal = {...textCapture,capture_id:id};
  const live = {...textCapture,private:true,live_only:true};
  const next = {...textCapture,capture_id:'60000000-0000-4000-8000-000000000006'};
  const calls = [];
  const db = {async rpc(name,args) {
    calls.push([name,args.p_args]);
    if (name === 'private_companion_read') return {data:args.p_args.since ? {miss:true}
      : {value:{private:true,live_only:true,captures:[personal,live],messages:[],
        since:firstSince,has_more:true}},error:null};
    assert.equal(name,'life_cobrowse_read');
    assert.deepEqual(args.p_args,{since:firstSince});
    return {data:{value:{captures:[next],since:nextSince,has_more:false}},error:null};
  },storage:{from(){assert.fail('Capture list must not open Storage');}}};
  const first = await readCobrowse(db,oauth,id,{op:'captures'},signal);
  assert.deepEqual(first.value.captures,[personal,live]);
  assert.equal(first.value.since,firstSince);
  assert.equal(first.value.has_more,true);
  const second = await readCobrowse(db,oauth,id,{op:'captures',since:firstSince},signal);
  assert.deepEqual(second.value.captures,[next]);
  assert.equal(second.value.since,nextSince);
  assert.equal(second.value.has_more,false);
  assert.deepEqual(calls.map(([name])=>name),
    ['private_companion_read','private_companion_read','life_cobrowse_read']);
});

test('a signed page can ask only for its own live turn, without sending a code or content',async()=>{
  const query={kind:'private_answer',protocol_version:2,sent:true,private:true,session_id:session,device_id:device,
    generation:base.generation,id,tab_ref,sent_at};
  const exact=JSON.stringify(query);
  const makeSignature=(text,turn=id)=>{
    const digest=Uint8Array.from(createHash('sha256').update(text).digest());
    const frame=deviceStatementFrame('lemma.cobrowse-upload.v2\0',owner,device,turn,session,digest);
    return sign('sha256',frame,privateKey).toString('base64');
  };
  const signature=makeSignature(exact);
  const calls=[];
  let reply={waiting:true};
  const db={async rpc(name,args){
    calls.push([name,args]);
    if(name==='life_cobrowse_upload_authority')return {data:authority,error:null};
    assert.equal(name,'private_companion_take_answer');
    assert.equal(args.p_tab_ref,tab_ref);
    assert.equal(args.p_device,device);
    assert.equal(args.p_auth_session,authSession);
    assert.equal(args.p_session,session);
    assert.equal(args.p_id,id);
    assert.equal(args.p_sent_at,sent_at);
    assert.equal(args.p_attachment_version,null);
    return {data:reply,error:null};
  }};
  const poll=(body=exact,proof=signature)=>signedPrivateAnswer(db,caller,body,proof,signal);
  for(const patch of [{private:false},{sent:false},{code:'IAB-AAA'},{title:'Page'},{attachment_version:null},
      {id:undefined},{tab_ref:' '},{generation:-1},{sent_at:'invalid'}])
    assert.equal((await poll(JSON.stringify({...query,...patch}))).status,400);
  assert.equal((await poll('{"id":"'+id+'",'+exact.slice(1))).status,400);
  assert.equal(await poll(JSON.stringify(message)),null);
  assert.equal(calls.length,0);
  assert.equal((await poll(exact,makeSignature(exact,authSession))).status,400);
  assert.equal((await poll(JSON.stringify({...query,tab_ref:'another'}))).status,400);
  assert.deepEqual(calls.map(([name])=>name),Array(2).fill('life_cobrowse_upload_authority'));
  assert.deepEqual(await poll(),{status:200,privateAnswer:{waiting:true}});
  reply={answer:'Signed reply'};
  const result=await poll();
  assert.ok(result.status===200 && result.privateAnswer.answer===reply.answer);
  for(reply of [{code:'refused'},{waiting:true,answer:'extra'},{answer:' '},{answer:'a'.repeat(4001)},
      {answer:'one',turn:{}},null]) assert.deepEqual(await poll(),{status:409});
  assert.equal(calls.some(([name])=>!['life_cobrowse_upload_authority','private_companion_take_answer'].includes(name)),false);
});
