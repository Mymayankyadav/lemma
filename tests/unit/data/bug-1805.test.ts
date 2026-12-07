// @vitest-environment node
import assert from 'node:assert/strict';
import {it,vi} from 'vitest';
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'unused-worker'}));
vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));
import {publishAuth} from '../../../src/data/authBoundary';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {liveClient} from '../../../src/data/live/client';

it('bug #1805: a committed basic note has exactly one card even before retry and is not duplicated on retry',async()=>{
 const owner='owner-1805';
 publishAuth({id:owner});
 const input={projectSlug:'proofs',front:'Question',back:'Proof',type:'basic' as const,kind:'proof' as const};
 type Request={p_owner:string;p_operation:string;p_input:typeof input};
 type Receipt={status:string;operationId:string;noteNo:number;noteId:string};
 const notes:Array<{id:string;no:number}>=[],cards:Array<{id:string;note_id:string;ord:number}>=[];
 const receipts=new Map<string,Receipt>(),requests:Request[]=[];
 let responsesToLose=2;
 const from=vi.fn(()=>{throw Error('Note creation must not use separate table writes');});
 const rpc=vi.fn(async(name:string,request:Request)=>{
  assert.equal(name,'create_note_atomic');
  assert.equal(request.p_owner,owner);
  assert.deepEqual(request.p_input,input);
  requests.push(structuredClone(request));
  let receipt=receipts.get(request.p_operation);
  if(!receipt){
   const no=notes.length+1,id='note-'+no;
   // Model a server commit before the transport response is delivered.
   notes.push({id,no});cards.push({id:'card-'+no,note_id:id,ord:1});
   receipt={status:'ok',operationId:request.p_operation,noteNo:no,noteId:id};
   receipts.set(request.p_operation,receipt);
  }
  if(responsesToLose-->0)return {data:null,error:{message:'Failed to fetch'},status:0};
  return {data:receipt,error:null,status:200};
 });
 vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({data:{user:{id:owner}},error:null})},from,rpc} as never);
 const adapter=new LiveAdapter();
 await assert.rejects(adapter.createNote(input),{code:'offline'});
 // Both the original acknowledgement and the automatic replay were lost.
 assert.equal(requests.length,2);
 assert.deepEqual(notes,[{id:'note-1',no:1}]);
 assert.deepEqual(cards,[{id:'card-1',note_id:'note-1',ord:1}]);
 // A later resubmission must recognise the same operation, note and card.
 assert.deepEqual(await adapter.createNote(input),{noteNo:1});
 assert.equal(requests.length,3);
 assert.deepEqual(requests,[requests[0],requests[0],requests[0]]);
 assert.deepEqual(notes,[{id:'note-1',no:1}]);
 assert.deepEqual(cards,[{id:'card-1',note_id:'note-1',ord:1}]);
 assert.equal(receipts.size,1);
 assert.equal(from.mock.calls.length,0);
});
