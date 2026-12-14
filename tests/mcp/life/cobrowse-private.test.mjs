import assert from 'node:assert/strict';
import {createHash,ECDH,generateKeyPairSync,sign} from 'node:crypto';
import test from 'node:test';
import {storeSignedCobrowseUpload} from '../../../supabase/functions/mcp/life-device-cobrowse.ts';
import {deviceStatementFrame} from '../../../supabase/functions/mcp/life-device-signature.ts';
import {owner,device,authSession,session,captureId,textCapture,imageCapture,jpeg,jpegBase64} from './cobrowse-fixture.mjs';

const caller = {p_owner:owner,p_auth_session:authSession};
const signal = new AbortController().signal;
const id = '50000000-0000-4000-8000-000000000005';
const sent_at = '2026-12-08T10:00:00Z';
const tab_ref = textCapture.tab_ref;
const base = {protocol_version:2,sent:true,private:true,session_id:session,device_id:device,generation:5,
  attachment_version:2,tab_ref,sent_at,site_domain:null};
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
  const site_domain = new URL(capture.url).hostname;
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
  for (const patch of [{kind:'unknown'},{extra:true},{tab_ref:null},{sent_at:'yesterday'},
    {message:{...message.message,extra:true}},{site_domain:'example.invalid/path'}]) {
    assert.deepEqual(await send(db,{...message,...patch}),{status:400});
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(await send(db,message,id,captureId),{status:400});
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority']);
  calls.length = 0;
  for (const ref of [tab_ref,null]) {
    const close = {...base,tab_ref:ref,kind:'private_close',id};
    assert.deepEqual(await send(db,close),{status:204});
    assert.equal(calls.at(-1)[0],'private_companion_close');
    assert.equal(calls.at(-1)[1].p_tab_ref,ref);
  }
  assert.deepEqual(calls.map(([name])=>name),['life_cobrowse_upload_authority','private_companion_close',
    'life_cobrowse_upload_authority','private_companion_close']);
});

test('ordinary owner message retains the original signed RPC and payload', async () => {
  const {tab_ref:_tab,sent_at:_at,site_domain:_domain,...ordinary} = message;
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
