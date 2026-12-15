import test from 'node:test';
import assert from 'node:assert/strict';
import {browserScreenshotPath,decodeScreenshot,readBrowserScreenshot,storeBrowserScreenshot,validScreenshotPayload}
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

test('closed screenshot payload accepts the bounded JPEG and rejects extra fields, invalid scale, pixel count and marks',()=>{
  assert.equal(validScreenshotPayload(payload),true);
  assert.deepEqual(decodeScreenshot(payload,encoded),bytes);
  for (const extra of [
    {...payload,text:'not part of the contract'},
    {...payload,screenshot:{...payload.screenshot,secret:'private'}},
    {...payload,image:{...payload.image,blob:'foreign object'}},
    {...payload,screenshot:{...payload.screenshot,scale:0}},
    {...payload,screenshot:{...payload.screenshot,width:1568,height:1568}},
    {...payload,screenshot:{...payload.screenshot,marks:[{n:13,target_ref:'e12'}]}},
    {...payload,image:{...payload.image,bytes:1_000_001}},
  ]) assert.equal(decodeScreenshot(extra,encoded),null);
  assert.equal(decodeScreenshot(payload,encoded.slice(4)),null);
  const png=Buffer.from([0x89,0x50,0x4e,0x47]);
  assert.equal(decodeScreenshot({...payload,image:{mime:'image/jpeg',bytes:png.length}},png.toString('base64')),null);
  assert.equal(decodeScreenshot({...payload,screenshot:{...payload.screenshot,width:2}},encoded),null);
  assert.equal(browserScreenshotPath('../other',session,command),null);
});

test('valid screenshot stored and read as image content, no overwrite even on a conflicting retry',async()=>{
  const objects=new Map();
  const path=browserScreenshotPath(owner,session,command);
  const uploads=[];
  const db={storage:{from(bucket){
    assert.equal(bucket,'owner-captures');
    return {
      async upload(name,data,options){
        uploads.push([name,options]);
        if(objects.has(name)) return {error:new Error('exists')};
        objects.set(name,new Blob([data],{type:'image/jpeg'}));
        return {error:null};
      },
      async download(name){return {data:objects.get(name)??null,error:null};},
    };
  }}};
  assert.equal(path,`browser-screens/${owner}/${session}/${command}.jpg`);
  assert.equal(await storeBrowserScreenshot(db,owner,session,command,payload,encoded,signal),true);
  assert.equal(await storeBrowserScreenshot(db,owner,session,command,payload,encoded,signal),true);
  assert.equal(await storeBrowserScreenshot(db,owner,session,command,payload,
    Buffer.from(jpeg(2)).toString('base64'),signal),false);
  assert.ok(uploads.every(([name,options])=>name===path&&options.upsert===false));
  const {id,...meta}=payload.screenshot;
  assert.deepEqual(await readBrowserScreenshot(db,owner,session,command,payload,signal),{
    value:{screenshot:id,...meta,untrusted:true},image:{mimeType:'image/jpeg',data:encoded},
  });
  assert.equal(await readBrowserScreenshot(db,session,owner,command,payload,signal),null);
});

import {signDeviceResults} from './browser-approval-fixture.mjs';
import {storeSignedPhoneResult} from '../../../supabase/functions/mcp/browser-result-store.ts';
import {readBrowserWithSiteAccess} from '../../../supabase/functions/mcp/browser-relay.ts';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';

test('a device signature covers the JPEG, release rechecks after download and MCP lists both content items',async()=>{
  const issued = {kind:'screenshot',protocol_version:3,command_id:command,session_id:session,device_id:owner,
    issued_at:'2026-12-03T10:00:00Z',expires_at:'2026-12-03T10:02:00Z',correlation_id:command,args:{marks:true}};
  const {authority,signResult}=signDeviceResults(owner,issued);
  const metadata={protocol_version:3,command_id:command,completed_at:'2026-12-03T10:01:00Z',outcome:'done',payload};
  const exact=JSON.stringify({...metadata,image_base64:encoded});
  const signature=signResult(exact);
  const order=[];
  let stored;
  let revoked=false;
  const path=browserScreenshotPath(owner,session,command);
  const db={storage:{from(){return {
    async upload(name,data,options){
      assert.equal(name,path);assert.equal(options.upsert,false);
      order.push('upload');stored=new Blob([data]);return {error:null};
    },
    async download(name){assert.equal(name,path);order.push('download');return {data:stored,error:null};},
  };}},async rpc(name,args){
    order.push(name);
    if(name==='life_phone_result_authority')return {data:authority};
    if(name==='life_record_browser_v3_result'){
      assert.deepEqual(args.p_payload,payload);
      assert.ok(!JSON.stringify(args).includes(encoded));
      return {data:true};
    }
    if(name==='life_browser_begin')return {data:{command:{...issued,correlation_id:args.p_request_key}}};
    if(name==='life_browser_poll')return {data:{state:'result',result:metadata}};
    assert.equal(name,'life_browser_release');assert.equal(args.p_valid,true);
    return {data:revoked?{code:'expired'}:{mark_aliases:{e12:'e203'},value:{session,status:'done',payload}}};
  }};
  const phone={p_owner:owner,p_auth_session:session};
  const altered=JSON.stringify({...metadata,image_base64:Buffer.from(jpeg(2)).toString('base64')});
  assert.equal(await storeSignedPhoneResult(db,phone,altered,signature,signal),400);
  assert.equal(stored,undefined);
  assert.equal(await storeSignedPhoneResult(db,phone,exact,signature,signal),204);
  const resource='https://example.invalid/mcp/life',issuer='https://example.invalid/auth/v1';
  const profile={enabled:true,resource,issuer,browserV3Enabled:async()=>true,registered:async()=>true,
    verify:async()=>({sub:owner,client_id:command,session_id:session,exp:2_000_000_000,
      aud:'authenticated',role:'authenticated',is_anonymous:false,iss:issuer}),
    admit:async(_caller,_key,_op,valid)=>valid?'allowed':'invalid_arguments',recordDenial:async()=>true,
    call:async(caller,key,_tool,args,abort)=>readBrowserWithSiteAccess(db,caller,key,args,abort)};
  const request=async(method,params)=>{
    const response=await serveLife(new Request(resource,{method:'POST',
      headers:{Authorization:'Bearer fixture.example.token','Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),profile);
    assert.equal(response.status,200);const body=await response.text();
    if(method==='tools/list')assert.ok(Buffer.byteLength(body)<=8000);
    return JSON.parse(body).result;
  };
  const first=await request('tools/list',{});
  assert.ok(first.nextCursor);
  const second=await request('tools/list',{cursor:first.nextCursor});
  assert.ok(second.tools.some(t=>t.name==='browser_request_site'));
  assert.match(first.tools.find(t=>t.name==='browser_read').description,/Snapshot first/);
  const read=()=>request('tools/call',{name:'browser_read',arguments:{session,op:'screenshot',marks:true}});
  const response=await read();
  assert.deepEqual(response.content.map(item=>item.type),['text','image']);
  assert.deepEqual(response.content[1],{type:'image',mimeType:'image/jpeg',data:encoded});
  const text=JSON.parse(response.content[0].text);
  assert.deepEqual(text.marks,[{n:12,target_ref:'e203'}]);
  assert.equal(text.screenshot,'s3');assert.equal('image' in text,false);
  assert.deepEqual(order.slice(-4),['life_browser_begin','life_browser_poll','download','life_browser_release']);
  revoked=true;
  const denied=await read();
  assert.equal(denied.isError,true);assert.equal(denied.content.length,1);
  assert.equal(JSON.stringify(denied).includes(encoded),false);
});

test('the full 1 MB signed JPEG reaches Storage but an extra byte or a malformed signed envelope never does',async()=>{
  // Keep a real complete scan, with legal APP2 segments to exercise the exact byte boundary.
  const jpegAt=size=>{
    const image=Buffer.alloc(size);
    image.set(bytes.subarray(0,2));
    let offset=2;
    const end=size-bytes.length+2;
    while (offset<end) {
      const segment=Math.min(60_000,end-offset);
      image.set([0xff,0xe2],offset);
      image.writeUInt16BE(segment-2,offset+2);
      offset+=segment;
    }
    image.set(bytes.subarray(2),offset);
    return image;
  };
  const issued={kind:'screenshot',protocol_version:3,command_id:command,session_id:session,device_id:owner,
    issued_at:'2026-12-03T10:00:00Z',expires_at:'2026-12-03T10:02:00Z',correlation_id:command,args:{marks:true}};
  const {authority,signResult}=signDeviceResults(owner,issued);
  const phone={p_owner:owner,p_auth_session:session};
  const uploads=[];
  let records=0;
  const db={storage:{from:()=>({async upload(name,data,options){
    assert.equal(name,browserScreenshotPath(owner,session,command));
    assert.equal(options.upsert,false);
    uploads.push(data.byteLength);
    return {error:null};
  }})},async rpc(name,params){
    if(name==='life_phone_result_authority')return {data:authority};
    assert.equal(name,'life_record_browser_v3_result');
    assert.equal(params.p_payload.image.bytes,1_000_000);
    assert.equal(Object.hasOwn(params.p_payload,'image_base64'),false);
    records++;
    return {data:true};
  }};
  const envelope=size=>({protocol_version:3,command_id:command,completed_at:'2026-12-03T10:01:00Z',outcome:'done',
    payload:{...payload,image:{...payload.image,bytes:size}},image_base64:jpegAt(size).toString('base64')});
  const send=body=>{
    const exact=JSON.stringify(body);
    return storeSignedPhoneResult(db,phone,exact,signResult(exact),signal);
  };
  const largest=envelope(1_000_000);
  assert.ok(Buffer.byteLength(JSON.stringify(largest))>1024*1024);
  for (const invalid of [envelope(1_000_001),{...largest,image_base64:largest.image_base64.slice(4)},
    {...largest,extra:true},{...largest,image_base64:largest.image_base64.slice(0,-4)+'!!!!'}]) {
    assert.equal(await send(invalid),400);
  }
  assert.deepEqual(uploads,[]);
  assert.equal(records,0);
  assert.equal(await send(largest),204);
  assert.deepEqual(uploads,[1_000_000]);
  assert.equal(records,1);
});
