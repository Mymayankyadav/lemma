import assert from 'node:assert/strict';
import test from 'node:test';
import commands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import captureFixtures from '../../../contracts/v2/owner-capture.fixtures.json' with {type:'json'};
import mediaFixtures from '../../../contracts/v2/media-info.fixtures.json' with {type:'json'};
import turnFixtures from '../../../contracts/v2/handoff-turn.fixtures.json' with {type:'json'};
import viewFixtures from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import {validMediaInfo,validOwnerCapture} from '../../../supabase/functions/mcp/browser-cobrowse-wire.ts';
import {relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';
import {storeSignedPhoneResult} from '../../../supabase/functions/mcp/browser-result-store.ts';
import {matchesCaptureJpeg,readCobrowse} from '../../../supabase/functions/mcp/life-cobrowse.ts';
import {verifyPhoneResult} from '../../../supabase/functions/mcp/life-device-result.ts';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {signDeviceResults} from './browser-approval-fixture.mjs';
import {owner,client,device,authSession,session,captureId,capturePath,textCapture,imageCapture,incompleteJpegs,jpeg,jpegBase64,
  jpegWithoutScanData,oversizedFrame} from './cobrowse-fixture.mjs';

const resource = 'https://example.invalid/functions/v1/mcp/life';
const issuer = 'https://example.invalid/auth/v1';
const caller = {owner,client,session:authSession,expiresAt:2_000_000_000};
const key = '50000000-0000-4000-8000-000000000005';
const signal = new AbortController().signal;
const captureArgs = {op:'capture',capture_id:captureId};
const version = '2025-11-25';

function mcpRequest(method,params = {},authorization = 'Bearer fixture.access.token') {
  return new Request(resource,{method:'POST',
    headers:{'Authorization':authorization,'MCP-Protocol-Version':version,'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:71,method,params}),
  });
}

const profile = {
  enabled:true,issuer,resource,
  verify:async token => token === 'fixture.access.token' ? {
    sub:owner,client_id:client,session_id:authSession,exp:caller.expiresAt,
    aud:'authenticated',role:'authenticated',is_anonymous:false,iss:issuer,
  } : null,
  registered:async () => true,
  admit:async (_caller,_key,_operation,valid) => valid ? 'allowed' : 'invalid_arguments',
  recordDenial:async () => true,
};

async function callRead(db, args, authorization) {
  // These fixtures exercise the existing durable read. Assert the new
  // private routing probe is owner/session/key/operation-bound and a miss,
  // then preserve all original durable RPC and storage assertions.
  let probes = 0;
  const response = await serveLife(mcpRequest('tools/call',{name:'browser_read',arguments:args},authorization),{
    ...profile,call:(actor,requestKey,_tool,input,abort) => readCobrowse({...db,rpc(name,params) {
      if (name !== 'private_companion_read') {
        assert.equal(probes,1);
        return db.rpc(name,params);
      }
      const {op,...p_args} = args;
      assert.deepEqual(params,{p_owner:actor.owner,p_oauth_client:actor.client,p_auth_session:actor.session,
        p_expires_at:actor.expiresAt,p_request_key:requestKey,p_op:op,p_args});
      probes++;
      return Promise.resolve({data:{miss:true},error:null});
    }},actor,requestKey,input,abort),
  });
  assert.equal(probes,response.status === 401 ? 0 : 1);
  return response;
}

test('capture releases bounded JPEG as an MCP image only after the audit transaction commits', async () => {
  const steps = [];
  let requestKey;
  const {promise:entered,resolve:rpcStarted} = Promise.withResolvers();
  const {promise:commit,resolve:recordAudit} = Promise.withResolvers();
  const db = {
    async rpc(name,args) {
      assert.equal(name,'life_cobrowse_read');
      assert.deepEqual(args,{p_owner:owner,p_oauth_client:client,p_auth_session:authSession,p_expires_at:caller.expiresAt,
        p_request_key:args.p_request_key,p_op:'capture',p_args:{capture_id:captureId}});
      if (requestKey !== undefined) {
        assert.equal(args.p_request_key,requestKey);
        steps.push('rechecked grant');
        return {data:{value:{capture:imageCapture}},error:null};
      }
      requestKey = args.p_request_key;
      rpcStarted();
      await commit;
      steps.push('committed audit');
      return {data:{value:{capture:imageCapture}},error:null};
    },
    storage:{from(bucket) {
      assert.equal(bucket,'owner-captures');
      return {async download(path) {
        assert.equal(path,capturePath);
        steps.push('downloaded');
        return {data:new Blob([jpeg],{type:'image/jpeg'}),error:null};
      }};
    }},
  };
  let resolved = false;
  const response = callRead(db,captureArgs).then(result => {resolved = true; return result;});
  await entered;
  assert.equal(resolved,false);
  assert.deepEqual(steps,[]);
  recordAudit();
  const {result} = await (await response).json();
  assert.deepEqual(steps,['committed audit','downloaded','rechecked grant']);
  assert.deepEqual(result.structuredContent,{capture:imageCapture,untrusted:true});
  assert.deepEqual(result.content,[
    {type:'text',text:JSON.stringify(result.structuredContent)},
    {type:'image',mimeType:'image/jpeg',data:jpegBase64},
  ]);
  assert.equal(JSON.stringify(result.structuredContent).includes(jpegBase64),false);
});

test('capture does not release a downloaded image if access is revoked during download', async () => {
  const {promise:entered,resolve:storageStarted} = Promise.withResolvers();
  const {promise:download,resolve:finishStorage} = Promise.withResolvers();
  let allowed = true;
  const receipts = [];
  const db = {
    async rpc(_name,args) {
      receipts.push(args.p_request_key);
      return {data:allowed ? {value:{capture:imageCapture}} : {code:'denied'},error:null};
    },
    storage:{from:() => ({async download() {
      storageStarted();
      await download;
      return {data:new Blob([jpeg]),error:null};
    }})},
  };
  const response = callRead(db,captureArgs);
  await entered;
  allowed = false;
  finishStorage();
  const {result} = await (await response).json();
  assert.equal(receipts.length,2);
  assert.equal(receipts[0],receipts[1]);
  assert.equal(result.structuredContent.code,'denied');
  assert.equal(result.structuredContent.capture,undefined);
  assert.equal(result.content.length,1);
});

test('denied, unauthenticated and failed-audit capture results cannot reach storage or MCP', async () => {
  let transactions = 0;
  const db = {
    async rpc() {
      transactions++;
      return {data:{code:'denied',details:{capture:imageCapture}},error:null};
    },
    storage:{from:() => assert.fail('Storage must not be opened')},
  };
  assert.equal((await callRead(db,captureArgs,'Bearer foreign.access.token')).status,401);
  assert.equal(transactions,0);
  const {result:denied} = await (await callRead(db,captureArgs)).json();
  assert.equal(transactions,1);
  assert.equal(denied.structuredContent.code,'denied');
  assert.ok(!Object.hasOwn(denied.structuredContent,'capture'));
  const failedAudit = {...db,rpc:async () => ({data:{value:{capture:imageCapture}},error:{message:'write failed'}})};
  const failed = await (await callRead(failedAudit,captureArgs)).json();
  assert.equal(failed.error.code,-32603);
  assert.equal(failed.result,undefined);
});

test('capture lists carry only audited metadata and hand-off reads release only the committed claim', async () => {
  const turn = {...turnFixtures.valid[0],state:'claimed'};
  const since = '2026-12-08T10:00:00.123456Z';
  const reads = [];
  let claimed = false;
  const db = {
    async rpc(name,args) {
      assert.equal(name,'life_cobrowse_read');
      reads.push([args.p_op,args.p_args]);
      if (args.p_op === 'captures') return {data:{value:{captures:[textCapture],since,has_more:false}},error:null};
      if (claimed) return {data:{code:'expired'},error:null};
      claimed = true;
      return {data:{value:{turn}},error:null};
    },
    storage:{from:() => assert.fail('Lists and turns do not load images')},
  };
  const {result:list} = await (await callRead(db,{op:'captures',since})).json();
  assert.deepEqual(list.structuredContent,{captures:[textCapture],since,has_more:false,untrusted:true});
  assert.equal(list.content.length,1);
  const args = {op:'turn',code:turn.code};
  const {result:first} = await (await callRead(db,args)).json();
  assert.deepEqual(first.structuredContent,{turn,untrusted:true});
  const {result:second} = await (await callRead(db,args)).json();
  assert.equal(second.structuredContent.code,'expired');
  assert.equal(second.structuredContent.turn,undefined);
  assert.deepEqual(reads,[['captures',{since}],['turn',{code:turn.code}],['turn',{code:turn.code}]]);
  for (const [input,value] of [
    [{op:'captures'},{captures:[imageCapture],has_more:false}],
    [args,{turn:{...turn,state:'open'}}],
    [args,{turn:{...turn,code:'AAA-BBB'}}],
  ]) {
    const bad = {...db,rpc:async () => ({data:{value},error:null})};
    assert.equal((await (await callRead(bad,input)).json()).error.code,-32603);
  }
});

test('capture rejects unsafe outlines, alternate storage keys and inconsistent JPEG bytes', async () => {
  for (const capture of captureFixtures.valid) assert.equal(validOwnerCapture(capture),true);
  for (const capture of captureFixtures.invalid) assert.equal(validOwnerCapture(capture),false);
  const invalidOutlines = [
    '<script>fixture</script>','<p onclick="fixture">Visible</p>','<p hidden>Hidden</p>',
    '<input value="fixture">','<img src="https://example.invalid/fixture">','<p><b>Mixed</b></p>',
    '<a href="javascript:fixture">Bad scheme</a>','<a href="jav&#x61;script:fixture">Encoded scheme</a>',
    '<a href="java&#x09;script&colon;fixture">Encoded scheme</a>','<p>'+'é'.repeat(8*1024)+'</p>',
  ];
  for (const outline of invalidOutlines) assert.equal(validOwnerCapture({...textCapture,outline}),false,outline.slice(0,60));
  assert.equal(matchesCaptureJpeg(jpeg,imageCapture.image),true);
  assert.equal(matchesCaptureJpeg(oversizedFrame(),imageCapture.image),false);
  assert.equal(matchesCaptureJpeg(jpeg.subarray(0,-2),{...imageCapture.image,bytes:jpeg.length-2}),false);
  const failRead = async (capture,bytes) => (await (await callRead({
    rpc:async () => ({data:{value:{capture}},error:null}),
    storage:{from:() => {
      assert.ok(bytes,'Invalid metadata must fail before downloading');
      return {download:async () => ({data:new Blob([bytes]),error:null})};
    }},
  },captureArgs)).json()).error?.code;
  assert.equal(await failRead({...imageCapture,outline:invalidOutlines[0]}),-32603);
  assert.equal(await failRead({...imageCapture,image:{...imageCapture.image,blob:client+'/'+captureId}}),-32603);
  assert.equal(await failRead({...imageCapture,image:{...imageCapture.image,bytes:1048577}}),-32603);
  assert.equal(await failRead({...imageCapture,image:{...imageCapture.image,mime:'image/png'}}),-32603);
  assert.equal(await failRead(imageCapture,oversizedFrame()),-32603);
  const emptyScan = jpegWithoutScanData();
  const emptyScanCapture = {...imageCapture,image:{...imageCapture.image,bytes:emptyScan.length}};
  assert.equal(matchesCaptureJpeg(emptyScan,emptyScanCapture.image),false);
  assert.equal(await failRead(emptyScanCapture,emptyScan),-32603);
  const restartWithoutData = Buffer.concat([emptyScan.subarray(0,-2),Buffer.of(0xff,0xd0),emptyScan.subarray(-2)]);
  assert.equal(matchesCaptureJpeg(restartWithoutData,{...imageCapture.image,bytes:restartWithoutData.length}),false);
  for (const bytes of incompleteJpegs()) {
    const capture = {...imageCapture,image:{...imageCapture.image,bytes:bytes.length}};
    assert.equal(matchesCaptureJpeg(bytes,capture.image),false);
    assert.equal(await failRead(capture,bytes),-32603);
  }
});

const baseCommand = {...commands.valid.find(command => command.kind === 'act'),session_id:session,
  correlation_id:key,device_id:device};
const clock = {now:() => 0,wait:async () => assert.fail('A terminal phone result is ready')};

function relayFixture({command,reply,denial,commit = Promise.resolve(),releaseError = null,releasePayload = reply?.payload}) {
  const seen = [];
  const db = {async rpc(name,args) {
    seen.push(name);
    if (name === 'life_cobrowse_begin') {
      assert.equal(args.p_session,session);
      assert.equal(args.p_owner,owner);
      return {data:denial ? {code:denial} : {command},error:null};
    }
    if (name === 'life_cobrowse_poll') return {data:{state:'result',result:reply},error:null};
    assert.equal(name,'life_cobrowse_release');
    await commit;
    const details = {session,payload:releasePayload};
    const data = !args.p_valid ? {code:'refused'} : reply.outcome === 'done'
      ? {value:{status:'done',...details}} : {code:reply.outcome,details};
    return {data,error:releaseError};
  }};
  return {db,seen};
}

test('view batches use the dedicated relay, honor session denials and release signed secure-field refusals', async () => {
  const [say,annotate] = viewFixtures.valid;
  const command = {...baseCommand,args:{steps:[say,annotate]}};
  const reply = {protocol_version:1,command_id:command.command_id,completed_at:command.issued_at,
    outcome:'refused',payload:{kind:'steps',results:[
      {step_index:0,outcome:'applied'},{step_index:1,outcome:'refused',code:'secure_field'},
    ]}};
  const signed = signDeviceResults(owner,command);
  const json = JSON.stringify(reply);
  assert.deepEqual((await verifyPhoneResult(owner,signed.authority,json,signed.signResult(json))).payload,reply.payload);
  const request = {session,steps:command.args.steps};
  const {db,seen} = relayFixture({command,reply});
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',request,signal,clock),
    {code:'refused',details:{session,payload:reply.payload,untrusted:true}});
  assert.deepEqual(seen,['life_cobrowse_begin','life_cobrowse_poll','life_cobrowse_release']);
  for (const denial of ['denied','waiting_for_owner','paused']) {
    const denied = relayFixture({denial});
    assert.deepEqual(await relayBrowser(denied.db,caller,key,'browser_act',request,signal,clock),{code:denial});
    assert.deepEqual(denied.seen,['life_cobrowse_begin']);
  }
  const noQueue = {rpc:async () => assert.fail('Invalid batches must not queue')};
  for (const steps of [[annotate,{click:'e1'}],Array(6).fill(say),[viewFixtures.invalid[0]]]) {
    assert.deepEqual(await relayBrowser(noQueue,caller,key,'browser_act',{session,steps},signal,clock),{code:'refused'});
  }
});

const mediaCommand = {...baseCommand,protocol_version:2,kind:'media_info',args:{tab_ref:'lesson-tab'}};
const mediaArgs = {op:'media_info',tab:'lesson-tab',session};
const callMedia = db => relayBrowser(db,caller,key,'browser_read',mediaArgs,signal,clock);

function phoneMediaResult(media, outcome = 'done') {
  return {protocol_version:2,command_id:mediaCommand.command_id,completed_at:mediaCommand.issued_at,
    outcome,payload:{kind:'media_info',media}};
}

async function storeMediaResult(wire, expectedStatus = 204) {
  const signed = signDeviceResults(owner,mediaCommand);
  const input = JSON.stringify(wire);
  let stored;
  const db = {async rpc(name,args) {
    assert.equal(args.p_owner,owner);
    assert.equal(args.p_auth_session,authSession);
    assert.equal(args.p_command,wire.command_id);
    if (name === 'life_phone_result_authority') return {data:signed.authority,error:null};
    assert.equal(name,'life_record_phone_result');
    assert.equal(args.p_outcome,wire.outcome);
    assert.deepEqual(args.p_payload,wire.payload);
    stored = {...wire,payload:args.p_payload};
    return {data:true,error:null};
  }};
  const status = await storeSignedPhoneResult(db,{p_owner:owner,p_auth_session:authSession},input,signed.signResult(input),signal);
  assert.equal(status,expectedStatus);
  return stored;
}

test('safe media metadata follows signed validation and the audited relay', async () => {
  const signed = signDeviceResults(owner,mediaCommand);
  const reply = phoneMediaResult(mediaFixtures.valid[0].media);
  const exact = JSON.stringify(reply);
  assert.deepEqual((await verifyPhoneResult(owner,signed.authority,exact,signed.signResult(exact))).payload,reply.payload);
  const {promise:commit,resolve:recordAudit} = Promise.withResolvers();
  const {db,seen} = relayFixture({command:mediaCommand,reply,commit});
  let resolved = false;
  const result = callMedia(db).then(value => {resolved = true; return value;});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen,['life_cobrowse_begin','life_cobrowse_poll','life_cobrowse_release']);
  assert.equal(resolved,false);
  recordAudit();
  assert.deepEqual(await result,{value:{status:'done',session,payload:reply.payload,untrusted:true}});
  await assert.rejects(callMedia(relayFixture({command:mediaCommand,reply,releaseError:'receipt failed'}).db),/transaction failed/i);
  for (const invalid of mediaFixtures.invalid) assert.equal(validMediaInfo(invalid),false);
});

test('media projection preserves successful reads with ambiguous labels and keeps source URLs out of MCP', async () => {
  const [mediaItem] = mediaFixtures.valid[0].media;
  const {title:_title,...withoutTitle} = mediaItem;
  const directURL = 'https://media.example.invalid/file.mp4';
  const ambiguousTitles = ['AC/DC live at River Plate','Audio/video overview'];
  const unsafeReferences = ['media/lecture','media%2Flecture','play?lesson=42','?lesson=42','play%3Flesson%3D42',
    'play?autoplay',directURL,'assets/lesson.mp4?key=fixture','assets/lesson.MP4.','../streams/lesson.m3u8',
    'assets%2Flesson%2Em4a','captions.vtt','/v/fixture','assets/channel/manifest'];
  const clean = {...mediaItem,title:'Audio / video lesson 1/2',
    site_download_links:[{element_id:'pm:download',text:'Want a copy? Download the MP4.'}]};
  const receipt = phoneMediaResult([
    clean,...ambiguousTitles.map(title => ({...clean,title})),
    ...unsafeReferences.map(reference => ({...mediaItem,title:'Play '+reference,
      licence:{...mediaItem.licence,label:reference,url:directURL},
      site_download_links:[{element_id:'pm:download',text:reference}],captions:[{lang:reference,kind:'captions'}],
    })),
  ]);
  const stored = await storeMediaResult(receipt);
  const {db} = relayFixture({command:mediaCommand,reply:stored});
  const response = await serveLife(mcpRequest('tools/call',{name:'browser_read',arguments:mediaArgs}),{
    ...profile,call:(actor,_requestKey,tool,args,abort) => relayBrowser(db,actor,key,tool,args,abort,clock),
  });
  const {result} = await response.json();
  assert.equal(result.isError,undefined);
  assert.equal(result.structuredContent.status,'done');
  assert.equal(result.structuredContent.untrusted,true);
  assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
  assert.deepEqual(result.structuredContent.payload,{kind:'media_info',media:[
    clean,...ambiguousTitles.map(() => ({...withoutTitle,site_download_links:clean.site_download_links})),
    ...unsafeReferences.map(() => ({...withoutTitle,licence:{kind:'cc'},
      site_download_links:[{element_id:'pm:download',text:'Site download option'}],captions:[{lang:'und',kind:'captions'}],
    })),
  ]});
  for (const withheld of [...ambiguousTitles,...unsafeReferences]) assert.ok(!result.content[0].text.includes(withheld));
  // The raw audit and phone payload must still agree even when both disputed
  // labels would disappear from the final projection.
  const releasePayload = {kind:'media_info',media:[...stored.payload.media]};
  releasePayload.media[1] = {...releasePayload.media[1],title:'media/different'};
  assert.deepEqual(await callMedia(relayFixture({command:mediaCommand,reply:stored,releasePayload}).db),{code:'refused'});
});

test('empty signed media interruptions keep their audited status', async () => {
  for (const code of ['refused','paused','stale_ref']) {
    const reply = await storeMediaResult(phoneMediaResult([],code));
    assert.deepEqual(await callMedia(relayFixture({command:mediaCommand,reply}).db),
      {code,details:{session,payload:{kind:'media_info',media:[]},untrusted:true}});
  }
  assert.equal(await storeMediaResult(phoneMediaResult(mediaFixtures.valid[0].media,'paused'),400),undefined);
});

test('tools/list publishes both co-browsing boundaries and fits the 8,000-character budget', async () => {
  const response = await serveLife(mcpRequest('tools/list'),profile);
  const body = await response.text();
  assert.ok(body.length <= 8000,body.length);
  const {result:{tools}} = JSON.parse(body);
  const browser = tools.find(tool => tool.name === 'browser_read');
  assert.match(browser.description,/Never save streams or protected media; suggest legitimate options only\./u);
  assert.match(browser.description,/Never identify people by face; quote sources only; no personal profiles\./u);
});
