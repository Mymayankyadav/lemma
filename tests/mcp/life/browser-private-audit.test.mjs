import test from 'node:test';
import assert from 'node:assert/strict';
import {browserScreenshotPath}
  from '../../../supabase/functions/mcp/browser-screenshot.ts';

const owner='90000000-0000-4000-8000-000000000001';
const session='90000000-0000-4000-8000-000000000002';
const command='90000000-0000-4000-8000-000000000003';
const signal=new AbortController().signal;

// Complete one-pixel baseline grayscale JPEG with a single DC and EOB code.
function jpeg(quantizer=1) {
  return Uint8Array.from([0xff,0xd8,0xff,0xdb,0,67,0,...Array(64).fill(quantizer),
    0xff,0xc0,0,11,8,0,1,0,1,1,1,0x11,0,
    0xff,0xc4,0,20,0,1,...Array(15).fill(0),0,
    0xff,0xc4,0,20,0x10,1,...Array(15).fill(0),0,
    0xff,0xda,0,8,1,1,0,0,63,0,0x3f,0xff,0xd9]);
}
const bytes=jpeg();
const encoded=Buffer.from(bytes).toString('base64');
const payload={kind:'screenshot',screenshot:{id:'s3',width:1,height:1,scale:0.743,tab:'t1',
  url:'https://site.example/a',title:'Page',marks:[{n:12,target_ref:'e12'}]},image:{mime:'image/jpeg',bytes:bytes.length}};

import {signDeviceResults} from './browser-approval-fixture.mjs';
import {storeSignedPhoneResult} from '../../../supabase/functions/mcp/browser-result-store.ts';
import {relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';
import {cleanExpiredCaptureObjects} from '../../../supabase/functions/mcp/life-device-cobrowse.ts';
const caller={owner,client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:2_000_000_000};
const page={url:payload.screenshot.url,title:'Only in memory',tab:'t1',profile:'private'};
const issued={kind:'screenshot',protocol_version:3,command_id:command,session_id:session,device_id:owner,
  issued_at:'2026-12-03T10:00:00Z',expires_at:'2026-12-03T10:02:00Z',correlation_id:command,args:{marks:true}};
const completed_at='2026-12-03T10:01:00Z';

test('Private pixels reach only the supervised read and are gone by release, even without a profile',async()=>{
  for(const metadata of [page,undefined]){
    const projected={...payload,...(metadata&&{page:metadata})};
    const result={protocol_version:3,command_id:command,completed_at,outcome:'done',payload:projected};
    const exact=JSON.stringify({...result,image_base64:encoded});
    const {authority,signResult}=signDeviceResults(owner,issued);
    const objects=new Map(),path=browserScreenshotPath(owner,session,command,true);
    assert.match(path,/^browser-private\//);
    const db={storage:{from(){return {
      async upload(name,data){assert.equal(name,path);objects.set(name,new Blob([data]));return {error:null};},
      async download(name){return {data:objects.get(name),error:null};},
      async remove(paths){assert.deepEqual(paths,[path]);objects.delete(path);return {error:null};},
    };}},async rpc(name,args){
      if(name==='life_phone_result_authority')return {data:{...authority,tab_profiles:true}};
      if(name==='life_record_browser_v3_result'){
        assert.deepEqual(args.p_payload,projected);
        assert.ok(!JSON.stringify(args).includes(encoded));
        return {data:true};
      }
      if(name==='life_browser_begin')return {data:{command:issued}};
      if(name==='life_browser_poll')return {data:{state:'result',private_step:true,result}};
      assert.equal(name,'life_browser_release');
      assert.equal(objects.size,0);
      return {data:{value:{session,status:'done',payload:projected}}};
    }};
    assert.equal(await storeSignedPhoneResult(db,{p_owner:owner,p_auth_session:session},exact,signResult(exact),signal),204);
    assert.equal(objects.size,1);
    const reply=await relayBrowser(db,caller,command,'browser_read',{op:'screenshot',marks:true,session},signal);
    assert.equal(reply.image.data,encoded);
    assert.equal(objects.size,0);
  }
});
test('a sweep removes an orphaned Private upload through Storage and no unrecognized path',async()=>{
  const paths=[browserScreenshotPath(owner,session,command,true)],removed=[];
  const db={storage:{from(){return {async remove(batch){removed.push(...batch);return {error:null};}};}},
    async rpc(name){assert.equal(name,'life_cobrowse_cleanup');return {data:{paths:removed.length?[]:paths}};}};
  assert.equal(await cleanExpiredCaptureObjects(db,'f'.repeat(64),signal),204);
  assert.deepEqual(removed,paths);
  removed.length=0;paths.push('browser-private/foreign');
  assert.equal(await cleanExpiredCaptureObjects(db,'f'.repeat(64),signal),503);
  assert.deepEqual(removed,[]);
});
test('a Private action never submits URL, domain or typed values to the detail recorder',async()=>{
  const steps=[{kind:'go',url:'https://nested.site.example/path'},{kind:'type_focused',text:'Private input'}];
  const details=[],act={...issued,kind:'act',args:{steps}};
  const receipt={kind:'steps',page,results:steps.map((_,step_index)=>({step_index,outcome:'applied',
    changed:{url:false,title:false,content:true},settled:true}))};
  const db={async rpc(name,args){
    if(name==='life_browser_begin_v3')return {data:{command:act}};
    if(name==='life_browser_poll')return {data:{state:'result',private_step:true,
      result:{protocol_version:3,command_id:command,completed_at,outcome:'done',payload:receipt}}};
    if(name==='life_browser_release')return {data:{record_steps:true,private_step:true,value:{session,status:'done',payload:receipt}}};
    assert.equal(name,'life_browser_record_step_details');details.push(args);return {data:true};
  }};
  const response=await relayBrowser(db,caller,command,'browser_act',{session,steps:[{go:steps[0].url},{type_focused:steps[1].text}]},signal);
  assert.equal(response.value.status,'done');
  assert.deepEqual(details,steps.map((step,index)=>({p_owner:owner,p_request_key:command,p_position:index+1,
    p_kind:step.kind,p_detail:{},p_screenshot_path:null})));
});
test('a final page never declassifies a profile-aware step or the applied prefix of a paused batch',async()=>{
  for(const [source,target,paused] of [
    ['private','personal',false],['personal','private',false],['private',undefined,true],
  ]) {
    const steps=[{kind:'go',url:'https://nested.site.example/'+source},{kind:'tab_switch',tab:'t2'}];
    const details=[],act={...issued,kind:'act',args:{steps}};
    const receipt={kind:'steps',...(target && {page:{...page,tab:'t2',profile:target}}),
      results:steps.slice(0,paused?1:2).map((_,step_index)=>({step_index,outcome:'applied',
        changed:{url:true,title:true,content:true},settled:true}))};
    const outcome=paused?'paused':'done';
    const db={async rpc(name,args){
      if(name==='life_browser_begin_v3')return {data:{command:act}};
      if(name==='life_browser_poll')return {data:{state:'result',tab_profiles:true,
        result:{protocol_version:3,command_id:command,completed_at,outcome,payload:receipt}}};
      if(name==='life_browser_release')return {data:{record_steps:true,screenshot_path:'not-for-audit',
        ...(paused?{code:'paused'}:{value:{session,status:'done',payload:receipt}})}};
      assert.equal(name,'life_browser_record_step_details');details.push(args);return {data:true};
    }};
    const reply=await relayBrowser(db,caller,command,'browser_act',{session,
      steps:[{go:steps[0].url},{tab_switch:'t2'}]},signal);
    assert.equal(paused?reply.code:reply.value.status,outcome);
    assert.deepEqual(details,steps.map((step,index)=>({p_owner:owner,p_request_key:command,p_position:index+1,
      p_kind:step.kind,p_detail:{},p_screenshot_path:null})));
  }
});

test('a retained stale ref must match the original target digest and exact signed command context',async()=>{
  const {createHash}=await import('node:crypto');
  const {verifyPhoneResult}=await import('../../../supabase/functions/mcp/life-device-result.ts');
  const context={kind:'act',protocol_version:3,command_id:command,session_id:session,device_id:owner,correlation_id:command};
  const {authority,signResult}=signDeviceResults(owner,context);
  const retained={count:1,targets:[createHash('sha256').update('target_one').digest('hex')]};
  const witness={...authority,retained,tab_profiles:true};
  const check=(target_ref,patch={})=>{
    const exact=JSON.stringify({protocol_version:3,command_id:command,completed_at,outcome:'stale_ref',payload:{target_ref}});
    return verifyPhoneResult(owner,{...witness,...patch},exact,signResult(exact));
  };
  assert.equal((await check('target_one')).outcome,'stale_ref');
  assert.equal(await check('target_two'),null);
  assert.equal(await check('target_one',{tab_profiles:false}),null);
  assert.equal(await check('target_one',{command:{...context,session_id:owner}}),null);
  assert.equal(await check('target_one',{command:{...context,command_id:owner}}),null);
  assert.equal(await check('target_one',{command:{...context,args:{steps:[]}}}),null);
  assert.equal(await check('target_one',{retained:{...retained,count:0}}),null);
});
