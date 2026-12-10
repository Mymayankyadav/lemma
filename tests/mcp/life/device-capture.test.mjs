import assert from 'node:assert/strict';
import {createHash,ECDH,generateKeyPairSync,sign} from 'node:crypto';
import test from 'node:test';
import {cleanExpiredCaptureObjects,storeSignedCobrowseUpload} from '../../../supabase/functions/mcp/life-device-cobrowse.ts';
import {lifeOwner} from '../../../supabase/functions/mcp/life-owner.ts';
import {owner,client,device,authSession,session,captureId,capturePath,textCapture,imageCapture,incompleteJpegs,jpeg,jpegBase64,
  jpegWithoutScanData,oversizedFrame} from './cobrowse-fixture.mjs';

const turnId = '50000000-0000-4000-8000-000000000005';
const caller = {p_owner:owner,p_auth_session:authSession};
const signal = new AbortController().signal;
const wire = {protocol_version:2,sent:true,private:false,device_id:device,session_id:session,generation:5,attachment_version:2};
const imageUpload = {...wire,kind:'capture',capture:imageCapture,image_base64:jpegBase64};
const textUpload = {...wire,kind:'capture',capture:textCapture};
const turn = {turn_id:turnId,sent_at:'2026-12-08T10:00:00Z',question:'How do I factor this expression?',
  capture_ids:[],url:'',title:''};
const turnUpload = {...wire,kind:'handoff_turn',attachment_version:null,turn};
const openTurn = {code:'QX7-K2P',question:turn.question,capture_ids:[],url:'',title:'',state:'open',expires_at:'2026-12-08T10:15:00Z'};
const {privateKey,publicKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const spki = publicKey.export({type:'spki',format:'der'});
const authority = {keyId:createHash('sha256').update(spki).digest('hex'),
  publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed')};

function signUpload(json, {actor = owner,phone = device,browser = session,id = captureId,domain = 'lemma.cobrowse-upload.v2\0'} = {}) {
  const uuid = value => Buffer.from(value.replaceAll('-',''),'hex');
  const payload = Buffer.concat([Buffer.from(domain),uuid(actor),uuid(phone),uuid(id),Buffer.of(1),
    uuid(browser),createHash('sha256').update(json).digest()]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.length);
  const frame = Buffer.concat([Buffer.from('lemma.a5.local\0'),Buffer.of(1,1),length,payload]);
  return sign('sha256',frame,privateKey).toString('base64');
}

function write(db,value,signing) {
  const exact = JSON.stringify(value);
  const signature = signUpload(exact,signing);
  return storeSignedCobrowseUpload(db,caller,exact,signature,signal);
}

function fixture({enrolled = authority,saved = true,existing = null,uploadError = null,context = wire} = {}) {
  const calls = [];
  const db = {
    async rpc(name,args) {
      calls.push([name,args]);
      const {p_key,p_result_sha256,p_payload,...requestedContext} = args;
      assert.deepEqual(requestedContext,{...caller,p_device:device,p_session:session,p_generation:context.generation,
        p_attachment_version:context.attachment_version});
      if (name === 'life_cobrowse_upload_authority') return {data:enrolled,error:null};
      assert.equal(args.p_key,authority.keyId);
      assert.match(args.p_result_sha256,/^\\x[0-9a-f]{64}$/u);
      if (name === 'life_cobrowse_create_turn') return {data:openTurn,error:null};
      assert.equal(name,'life_cobrowse_record_capture');
      return {data:saved,error:null};
    },
    storage:{from(bucket) {
      assert.equal(bucket,'owner-captures');
      return {
        async upload(path,bytes,options) {calls.push(['upload',path,Buffer.from(bytes),options]); return {error:uploadError};},
        async download(path) {calls.push(['download',path]);return {data:existing,error:null};},
      };
    }},
  };
  return {db,calls};
}

test('device Send stores a validated JPEG at its immutable owner path before committing signed metadata', async () => {
  const {db,calls} = fixture();
  assert.deepEqual(await write(db,imageUpload),{status:204});
  assert.deepEqual(calls.map(([name]) => name),['life_cobrowse_upload_authority','upload','life_cobrowse_record_capture']);
  assert.deepEqual(calls[1],['upload',capturePath,jpeg,{contentType:'image/jpeg',upsert:false}]);
  assert.deepEqual(calls[2][1].p_payload,imageCapture);
  assert.equal(calls[2][1].p_result_sha256,'\\x'+createHash('sha256').update(JSON.stringify(imageUpload)).digest('hex'));

  calls.length = 0;
  assert.deepEqual(await write(db,textUpload),{status:204});
  assert.deepEqual(calls.map(([name]) => name),['life_cobrowse_upload_authority','life_cobrowse_record_capture']);
});

test('owner messages bind the event ID, exact message bytes, phone and attached session in the existing A5 frame', async () => {
  const message = {text:'Please explain 📐',capture_ids:[captureId]};
  const upload = {...wire,kind:'owner_message',id:turnId,message};
  const writes = [];
  const db = {async rpc(name,args) {
    if (name === 'life_cobrowse_upload_authority') return {data:authority,error:null};
    assert.equal(name,'life_cobrowse_record_owner_message');
    writes.push(args);
    return {data:true,error:null};
  }};
  assert.deepEqual(await write(db,upload,{id:turnId}),{status:204});
  assert.deepEqual(writes,[{...caller,p_session:session,p_device:device,p_generation:5,p_attachment_version:2,
    p_key:authority.keyId,p_id:turnId,p_payload:message,
    p_result_sha256:'\\x'+createHash('sha256').update(JSON.stringify(upload)).digest('hex')}]);
  for (const altered of [{actor:client},{phone:client},{browser:client},{id:captureId},{domain:'lemma.device-result.v1\0'}]) {
    assert.deepEqual(await write(db,upload,{id:turnId,...altered}),{status:400});
  }
  const exact = JSON.stringify(upload);
  assert.deepEqual(await storeSignedCobrowseUpload(db,caller,exact+' ',signUpload(exact,{id:turnId}),signal),{status:400});
  assert.equal(writes.length,1);
  const stale = {rpc:async name => ({data:name === 'life_cobrowse_upload_authority' ? authority : false,error:null})};
  assert.deepEqual(await write(stale,upload,{id:turnId}),{status:409});
  const failed = {rpc:async name => name === 'life_cobrowse_upload_authority' ?
    {data:authority,error:null} : {data:null,error:{message:'database rejected write'}}};
  assert.deepEqual(await write(failed,upload,{id:turnId}),{status:409});
  assert.deepEqual(await write(failed,textUpload),{status:503});
});

test('owner message bounds count Unicode code points and reject an unattached or open-ended upload', async () => {
  const message = {text:'📐'.repeat(2000),capture_ids:[]};
  const upload = {...wire,kind:'owner_message',id:turnId,message};
  let checks = 0;
  const db = {rpc:async name => {checks++;return {data:name === 'life_cobrowse_upload_authority' ? authority : true,error:null};}};
  assert.deepEqual(await write(db,upload,{id:turnId}),{status:204});
  assert.equal(checks,2);
  for (const patch of [
    {text:''},{text:message.text+'x'},{text:'\u0001'.repeat(1600)},{text:'\ud800'},{capture_ids:Array(5).fill(captureId)},
    {capture_ids:['wrong']},{capture_ids:undefined},{text:undefined},{private:false},{image_base64:jpegBase64},
  ]) assert.deepEqual(await write(db,{...upload,message:{...message,...patch}},{id:turnId}),{status:400});
  for (const patch of [
    {id:undefined},{id:turnId+'\n'},{attachment_version:null},{sent:false},{private:true},{extra:true},
  ]) assert.deepEqual(await write(db,{...upload,...patch},{id:turnId}),{status:400});
  const duplicate = JSON.stringify(upload).replace('"id":','"id":"'+captureId+'","id":');
  assert.deepEqual(await storeSignedCobrowseUpload(db,caller,duplicate,signUpload(duplicate,{id:turnId}),signal),{status:400});
  assert.equal(checks,2);
});

test('capture and hand-off uploads require explicit Send, non-private context, and closed signed JSON', async () => {
  const {db,calls} = fixture();
  for (const patch of [
    {sent:false},{sent:undefined},{private:true},{private:undefined},{session_id:client},
    {capture:{...textCapture,private:true}},{capture:{...textCapture,outline:'<p hidden>Secret</p>'}},
    {composing:true},{image_base64:jpegBase64},{device_id:device+'\n'},
    {generation:undefined},{generation:null},{generation:'5'},{generation:-1},{generation:0.5},{generation:2**53},
    {attachment_version:undefined},{attachment_version:'2'},{attachment_version:0},{attachment_version:-1},
    {attachment_version:1.5},{attachment_version:2**53},
  ]) assert.deepEqual(await write(db,{...textUpload,...patch}),{status:400});
  for (const patch of [{sent:false},{private:true},{generation:undefined},{attachment_version:undefined},
    {turn:{...turn,code:openTurn.code}},{turn:{...turn,sent_at:'yesterday'}}]) {
    assert.deepEqual(await write(db,{...turnUpload,...patch},{id:turnId}),{status:400});
  }
  const exact = JSON.stringify(textUpload);
  for (const duplicate of [
    exact.replace('"sent":true','"sent":false,"\\u0073ent":true'),
    exact.replace('"generation":5','"generation":4,"generatio\\u006e":5'),
    exact.replace('"kind":"element"','"kind":"area","\\u006bind":"element"'),
  ]) {
    assert.deepEqual(JSON.parse(duplicate),textUpload);
    assert.deepEqual(await storeSignedCobrowseUpload(db,caller,duplicate,signUpload(duplicate),signal),{status:400});
  }
  assert.deepEqual(calls,[]);
});

test('phone upload signature binds the owner, phone, session, capture ID, domain and exact bytes', async () => {
  const exact = JSON.stringify(textUpload);
  const {db,calls} = fixture();
  for (const signing of [{actor:client},{phone:client},{browser:client},{id:turnId},{domain:'lemma.device-result.v1\0'}]) {
    assert.deepEqual(await write(db,textUpload,signing),{status:400});
  }
  assert.deepEqual(await storeSignedCobrowseUpload(db,caller,exact+' ',signUpload(exact),signal),{status:400});
  assert.ok(calls.every(([name]) => name === 'life_cobrowse_upload_authority'));
  for (const context of [{...wire,generation:6},{...wire,attachment_version:3}]) {
    const current = fixture({context});
    const tampered = JSON.stringify({...textUpload,...context});
    assert.deepEqual(await storeSignedCobrowseUpload(current.db,caller,tampered,signUpload(exact),signal),{status:400});
    assert.deepEqual(current.calls.map(([name]) => name),['life_cobrowse_upload_authority']);
  }
  const unenrolled = fixture({enrolled:null});
  assert.deepEqual(await write(unenrolled.db,imageUpload),{status:409});
  assert.deepEqual(unenrolled.calls.map(([name]) => name),['life_cobrowse_upload_authority']);
  const revokedDuringUpload = fixture({saved:false});
  assert.deepEqual(await write(revokedDuringUpload.db,imageUpload),{status:409});
  assert.equal(revokedDuringUpload.calls.at(-1)[0],'life_cobrowse_record_capture');
});

test('a signed Send cannot adopt a replacement generation or attachment before or during its upload', async () => {
  for (const replacement of [{...wire,generation:6},{...wire,attachment_version:3},{...wire,attachment_version:null}]) {
    for (const duringUpload of [false,true]) {
      const calls = [];
      let context = duringUpload ? wire : replacement;
      const db = {
        async rpc(name,args) {
          calls.push(name);
          assert.equal(args.p_generation,wire.generation);
          assert.equal(args.p_attachment_version,wire.attachment_version);
          const matches = args.p_generation === context.generation && args.p_attachment_version === context.attachment_version;
          if (name === 'life_cobrowse_upload_authority') return {data:matches ? authority : null,error:null};
          assert.equal(name,'life_cobrowse_record_capture');
          return {data:matches,error:null};
        },
        storage:{from:() => ({async upload() {
          calls.push('upload');
          context = replacement;
          return {error:null};
        }})},
      };
      assert.deepEqual(await write(db,imageUpload),{status:409});
      assert.deepEqual(calls,duringUpload ?
        ['life_cobrowse_upload_authority','upload','life_cobrowse_record_capture'] : ['life_cobrowse_upload_authority']);
    }
  }
});

test('an immutable image retry commits only identical bytes and rejects forged dimensions or content', async () => {
  const existing = new Blob([jpeg]);
  const retry = fixture({existing,uploadError:{statusCode:'409'}});
  assert.deepEqual(await write(retry.db,imageUpload),{status:204});
  assert.deepEqual(retry.calls.map(([name]) => name),['life_cobrowse_upload_authority','upload','download','life_cobrowse_record_capture']);
  const conflict = fixture({existing:new Blob([oversizedFrame()]),uploadError:{statusCode:'409'}});
  assert.deepEqual(await write(conflict.db,imageUpload),{status:409});
  assert.equal(conflict.calls.at(-1)[0],'download');
  const emptyScan = jpegWithoutScanData();
  const incompleteImages = incompleteJpegs().map(bytes => ({
    capture:{...imageCapture,image:{...imageCapture.image,bytes:bytes.length}},image_base64:bytes.toString('base64'),
  }));
  for (const change of [
    ...incompleteImages,
    {capture:{...imageCapture,image:{...imageCapture.image,blob:client+'/'+captureId}}},
    {capture:{...imageCapture,image:{...imageCapture.image,mime:'image/png'}}},
    {capture:{...imageCapture,image:{...imageCapture.image,width:1601}}},
    {image_base64:oversizedFrame().toString('base64')},
    {capture:{...imageCapture,image:{...imageCapture.image,bytes:emptyScan.length}},image_base64:emptyScan.toString('base64')},
    {image_base64:Buffer.alloc(jpeg.length).toString('base64')},
    {image_base64:jpegBase64.slice(0,-1)+'_'},
  ]) {
    const malformed = fixture();
    assert.deepEqual(await write(malformed.db,{...imageUpload,...change}),{status:400});
    assert.ok(malformed.calls.every(([name]) => name === 'life_cobrowse_upload_authority'));
  }
});

test('a signed local hand-off sends no storage object and the database supplies its one-time code', async () => {
  const {db,calls} = fixture({context:turnUpload});
  assert.deepEqual(await write(db,turnUpload,{id:turnId}),{status:200,turn:openTurn});
  assert.deepEqual(calls.map(([name]) => name),['life_cobrowse_upload_authority','life_cobrowse_create_turn']);
  assert.deepEqual(calls[1][1].p_payload,turn);
  assert.equal(Object.hasOwn(calls[1][1].p_payload,'code'),false);
});

test('device ingress authentication refuses OAuth callers, anonymous users and a different issuer', async () => {
  const issuer = 'https://example.invalid/auth/v1';
  const req = new Request('https://example.invalid/mcp/life/device-result',{headers:{Authorization:'Bearer a.b.c'}});
  const claims = {iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:owner,session_id:authSession};
  for (const patch of [{client_id:client},{client_id:null},{is_anonymous:true},{iss:'https://foreign.invalid/auth/v1'}]) {
    const db = {auth:{getClaims:async () => ({data:{claims:{...claims,...patch}},error:null})}};
    assert.equal(await lifeOwner(req,db,issuer),null);
  }
  const db = {auth:{getClaims:async () => ({data:{claims},error:null})}};
  assert.deepEqual(await lifeOwner(req,db,issuer),caller);
});

const cleanupSecret = 'a'.repeat(64);
const expiredPaths = Array.from({length:101},(_,index) => owner+
  '/70000000-0000-4000-8000-'+String(index+1).padStart(12,'0'));

function cleanupFixture({failBatch,repeat = false} = {}) {
  const calls = [];
  const remaining = new Set(expiredPaths);
  let batch = 0;
  const db = {
    async rpc(name,args) {
      assert.equal(name,'life_cobrowse_cleanup');
      calls.push(args.p_finish ? 'finish' : 'select');
      if (args.p_secret !== cleanupSecret) return {data:null,error:null};
      if (args.p_finish) {
        assert.equal(remaining.size,0);
        return {data:{paths:[]},error:null};
      }
      return {data:{paths:[...remaining].slice(0,100)},error:null};
    },
    storage:{from(bucket) {
      assert.equal(bucket,'owner-captures');
      return {async remove(paths) {
        calls.push(['delete objects',paths]);
        if (++batch === failBatch) return {error:'storage unavailable'};
        if (!repeat) for (const path of paths) assert.equal(remaining.delete(path),true);
        return {error:null};
      }};
    }},
  };
  return {db,calls,remaining};
}

test('expiry worker drains all object batches before finalizing the capture rows', async () => {
  const {db,calls,remaining} = cleanupFixture();
  assert.equal(await cleanExpiredCaptureObjects(db,cleanupSecret+'\n',signal),401);
  assert.deepEqual(calls,[]);
  assert.equal(await cleanExpiredCaptureObjects(db,'b'.repeat(64),signal),401);
  assert.deepEqual(calls,['select']);
  calls.length = 0;
  assert.equal(await cleanExpiredCaptureObjects(db,cleanupSecret,signal),204);
  assert.deepEqual(calls,['select',['delete objects',expiredPaths.slice(0,100)],
    'select',['delete objects',expiredPaths.slice(100)],'select','finish']);
  assert.equal(remaining.size,0);
});

test('expiry worker does not finalize after a failed or unproductive storage batch', async () => {
  const failed = cleanupFixture({failBatch:2});
  assert.equal(await cleanExpiredCaptureObjects(failed.db,cleanupSecret,signal),503);
  assert.deepEqual(failed.calls,['select',['delete objects',expiredPaths.slice(0,100)],
    'select',['delete objects',expiredPaths.slice(100)]]);
  assert.deepEqual([...failed.remaining],expiredPaths.slice(100));
  failed.calls.length = 0;
  assert.equal(await cleanExpiredCaptureObjects(failed.db,cleanupSecret,signal),204);
  assert.deepEqual(failed.calls,['select',['delete objects',expiredPaths.slice(100)],'select','finish']);
  const stuck = cleanupFixture({repeat:true});
  assert.equal(await cleanExpiredCaptureObjects(stuck.db,cleanupSecret,signal),503);
  assert.deepEqual(stuck.calls,['select',['delete objects',expiredPaths.slice(0,100)],'select']);
});
