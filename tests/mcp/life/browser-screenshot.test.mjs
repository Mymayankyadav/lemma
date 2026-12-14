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
