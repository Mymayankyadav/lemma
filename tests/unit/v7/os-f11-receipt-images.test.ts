import {describe,it,expect,vi} from 'vitest';
import {readReceiptImages} from '../../../src/data/ai-inbox';
const owner='11111111-1111-4111-8111-111111111111',capture='22222222-2222-4222-8222-222222222222',photo='33333333-3333-4333-8333-333333333333';
describe('OS-F11 receipt images',()=>{
 it('signs only owner capture image ids, not paths, SVGs or PDFs',async()=>{
  const sign=vi.fn(async()=>({data:{signedUrl:'https://example.test/signed'},error:null}));
  const eq=vi.fn();const query={select:()=>query,eq:(key:string,value:string)=>{eq(key,value);return query;},maybeSingle:async()=>({data:{attachments:[{id:photo,mime:'image/jpeg'},{id:photo,mime:'image/jpeg'},{id:'../other',mime:'image/png'},{id:capture,mime:'image/svg+xml'},{id:owner,mime:'application/pdf'}]},error:null})};
  const db={from:vi.fn(()=>query),storage:{from:vi.fn(()=>({createSignedUrl:sign}))}};
  expect(await readReceiptImages(db as never,owner,'capture:'+capture)).toEqual(['https://example.test/signed']);
  expect(eq.mock.calls).toEqual([['user_id',owner],['id',capture]]);
  expect(db.storage.from).toHaveBeenCalledWith('quick-captures');expect(sign).toHaveBeenCalledExactlyOnceWith(owner+'/'+photo,300);
  expect(await readReceiptImages(db as never,owner,'mail:'+capture)).toEqual([]);
 });
});
