// @vitest-environment node
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createClient,type User} from '@supabase/supabase-js';
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'unused-worker'}));
const mock=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}));
vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));
import {publishAuth} from '../../../src/data/authBoundary';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {liveClient} from '../../../src/data/live/client';

const input={projectSlug:'proofs',front:'Question',back:'Proof',type:'basic' as const,kind:'proof' as const};
const offline={message:'Failed to fetch'};
type Request={p_operation:string;p_owner:string;p_input:{front:string;type:string}};
function fixture({committed=true,replayError=false,throws=false,partial=false,error=offline as unknown,
 beforeDispatch=false,afterCommit=()=>{},afterReplay=()=>{}}={}){
 const state={note:false,cards:[] as number[],reviews:0,deletes:0};
 const requests:Request[]=[],writes:string[]=[];
 const receipts=new Map<string,{status:string;operationId:string;noteNo:number;noteId:string}>();
 mock.from.mockImplementation(()=>({delete:()=>{
  state.deletes++;state.note=false;state.cards=[];state.reviews=0;
  return {data:null,error:null};
 }}));
 mock.rpc.mockImplementation(async(name:string,request:Request)=>{
  expect(name).toBe('create_note_atomic');
  expect(request.p_owner).toBe('owner-1');
  requests.push(structuredClone(request));
  if(beforeDispatch&&requests.length===1)return {data:null,error:offline,status:0};
  const {p_operation:operationId,p_input:payload}=request;
  const prior=receipts.get(operationId);
  if(prior){
   afterReplay();
   return replayError
    ? {data:null,error:{code:'42501',message:'Read not permitted'},status:403}
    : {data:prior,error:null,status:200};
  }
  // No receipt or visible rows survive a failed variant insertion.
  if(!committed||partial)return {data:null,error,status:error===offline?0:403};
  writes.push('atomic note and cards');
  state.note=true;
  state.cards=payload.type==='cloze'?[1,2]:[1];
  // Another client grades the visible card before the first client receives its response.
  state.reviews++;
  const receipt={status:'ok',operationId,noteNo:42,noteId:'note-1'};
  receipts.set(operationId,receipt);
  afterCommit();
  if(throws)throw new TypeError('Failed to fetch');
  if(error&&!beforeDispatch)return {data:null,error,status:0};
  return {data:receipt,error:null,status:200};
 });
 return {state,requests,writes};
}
describe('bug #1816 uncertain card creation is never compensated by deleting its note',()=>{
 beforeEach(()=>{
  publishAuth({id:'owner-1'});mock.from.mockReset();mock.rpc.mockReset();vi.stubGlobal('navigator',{onLine:true});
  vi.mocked(liveClient).mockReturnValue({
   auth:{getUser:async()=>({data:{user:{id:'owner-1'}},error:null})},from:mock.from,rpc:mock.rpc,
  } as never);
 });
 afterEach(()=>vi.unstubAllGlobals());
 it('recovers a committed basic card after a lost acknowledgement and preserves a later grade',async()=>{
  const f=fixture();
  const [result]=await Promise.allSettled([new LiveAdapter().createNote(input)]);
  expect(f.state).toEqual({note:true,cards:[1],reviews:1,deletes:0});
  expect(result).toEqual({status:'fulfilled',value:{noteNo:42}});
  expect(f.requests).toEqual([expect.objectContaining({p_owner:'owner-1',p_input:input}),f.requests[0]]);
  expect(f.writes).toEqual(['atomic note and cards']);
  expect(mock.from).not.toHaveBeenCalled();
 });
 it.each([
  ['plain text',()=>new Response('Web server returned an unknown error',{status:520})],
  ['JSON',()=>Response.json({code:'520',message:'Web server returned an unknown error'},{status:520})],
 ] as const)('replays a committed creation on HTTP 520 with a %s body through the real PostgREST client',async(_format,gatewayError)=>{
  const f=fixture();
  const fetch=vi.fn<typeof globalThis.fetch>(async(url,options)=>{
   expect(String(url)).toBe('https://lemma.invalid/rest/v1/rpc/create_note_atomic');
   expect(options?.method).toBe('POST');
   const {data,error}=await mock.rpc('create_note_atomic',JSON.parse(String(options?.body)));
   return error?gatewayError():Response.json(data);
  });
  const client=createClient('https://lemma.invalid','test-publishable-key',{
   auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
   global:{fetch},
  });
  vi.spyOn(client.auth,'getUser').mockResolvedValue({data:{user:{id:'owner-1'} as User},error:null});
  vi.mocked(liveClient).mockReturnValue(client);

  const result=await Promise.allSettled([new LiveAdapter().createNote(input)]);
  expect(f.state).toEqual({note:true,cards:[1],reviews:1,deletes:0});
  expect(result).toEqual([{status:'fulfilled',value:{noteNo:42}}]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(f.requests).toEqual([expect.objectContaining({p_owner:'owner-1',p_input:input}),f.requests[0]]);
  expect(f.writes).toEqual(['atomic note and cards']);
 });
 it('also reconciles a thrown transport failure after commit',async()=>{
  const f=fixture({throws:true});
  await expect(new LiveAdapter().createNote(input)).resolves.toEqual({noteNo:42});
  expect(f.state.reviews).toBe(1);expect(f.state.deletes).toBe(0);
  expect(f.requests).toEqual([f.requests[0],f.requests[0]]);
 });
 it('requires an atomic commit of every cloze ordinal before reporting recovery',async()=>{
  const f=fixture({partial:true});
  await expect(new LiveAdapter().createNote({...input,type:'cloze',front:'{{c1::one}} {{c2::two}}'})).rejects.toMatchObject({code:'offline'});
  expect(f.state).toEqual({note:false,cards:[],reviews:0,deletes:0});
  expect(f.requests).toEqual([f.requests[0],f.requests[0]]);
 });
 it('recovers all committed cloze ordinals without replacing their grades',async()=>{
  const f=fixture();
  await expect(new LiveAdapter().createNote({...input,type:'cloze',front:'{{c1::one}} {{c2::two}}'})).resolves.toEqual({noteNo:42});
  expect(f.state).toEqual({note:true,cards:[1,2],reviews:1,deletes:0});
 });
 it('retains committed data when reconciliation is unavailable',async()=>{
  const f=fixture({replayError:true});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'offline'});
  expect(f.state).toEqual({note:true,cards:[1],reviews:1,deletes:0});
 });
 it('reports a definite rejected insertion without unsafe parent cleanup',async()=>{
  const f=fixture({committed:false,error:{code:'42501',message:'not permitted'}});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'auth'});
  expect(f.state).toEqual({note:false,cards:[],reviews:0,deletes:0});
  expect(f.requests).toHaveLength(1);
 });
 it('reports a structured database failure without treating it as an uncertain gateway response',async()=>{
  mock.rpc.mockResolvedValue({data:null,error:{code:'P0001',message:'Creation refused'},status:500});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'server',message:'Creation refused'});
  expect(mock.rpc).toHaveBeenCalledOnce();
 });
 it('does not claim success when the ambiguous insert has no visible cards',async()=>{
  const f=fixture({committed:false});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'offline'});
  expect(f.state).toEqual({note:false,cards:[],reviews:0,deletes:0});
 });
 it('can complete the atomic operation if the first attempt did not reach storage',async()=>{
  const f=fixture({beforeDispatch:true});
  await expect(new LiveAdapter().createNote(input)).resolves.toEqual({noteNo:42});
  expect(f.requests).toEqual([f.requests[0],f.requests[0]]);
  expect(f.writes).toEqual(['atomic note and cards']);
 });
 it('rejects a stale owner lookup after sign-out before reading or writing notes',async()=>{
  publishAuth(null);
  const f=fixture({error:null});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'auth'});
  expect(mock.from).not.toHaveBeenCalled();expect(mock.rpc).not.toHaveBeenCalled();
  expect(f.state.note).toBe(false);
 });
 it('rejects a retired auth generation before reconciliation without a read or delete',async()=>{
  const f=fixture({afterCommit:()=>publishAuth(null)});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'auth'});
  expect(f.requests).toHaveLength(1);expect(f.state.deletes).toBe(0);
 });
 it('rejects a retired auth generation after reconciliation without consuming a late receipt',async()=>{
  const f=fixture({afterReplay:()=>{publishAuth(null);publishAuth({id:'owner-1'});}});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'auth'});
  expect(f.state.reviews).toBe(1);expect(f.state.deletes).toBe(0);
 });
 it('guards the ordinary successful receipt too',async()=>{
  const f=fixture({error:null,afterCommit:()=>publishAuth(null)});
  await expect(new LiveAdapter().createNote(input)).rejects.toMatchObject({code:'auth'});
  expect(f.requests).toHaveLength(1);expect(f.state.deletes).toBe(0);
 });
 it('needs only one atomic command for an ordinary successful creation',async()=>{
  const f=fixture({error:null});
  await expect(new LiveAdapter().createNote(input)).resolves.toEqual({noteNo:42});
  expect(f.requests).toHaveLength(1);expect(f.writes).toEqual(['atomic note and cards']);
  expect(mock.from).not.toHaveBeenCalled();
 });
});
