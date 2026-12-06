import {beforeEach,describe,expect,it,vi} from 'vitest';
import {DemoAdapter} from '../../../src/data/demo/adapter';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {liveClient} from '../../../src/data/live/client';
vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));
beforeEach(()=>vi.clearAllMocks());

describe('N105.2 owner Atlas graph demo commands',()=>{
 it('creates, edits, reparents, links, unlinks and merges with versions and exact impact',async()=>{
  const api=new DemoAdapter(),graph=await api.getAtlas(),subjectId=graph.subjects[0].id;
  const source=await api.createConcept({subjectId,name:'New proof chain source'});
  const keep=await api.createConcept({subjectId,name:'New proof chain kept'});
  expect(source.status).toBe('ok');
  expect(source.concept.version).toBe(1);
  const from=source.concept.id,to=keep.concept.id;
  expect(await api.getConceptVersion(from)).toBe(1);
  const edited=await api.updateConcept(from,1,{name:'Proof chain revised',blurb:'Replaced'});
  expect(edited.concept.version).toBe(2);
  await expect(api.updateConcept(from,1,{name:'Stale'})).rejects.toMatchObject({code:'conflict'});
  const parent=await api.reparentConcept(from,2,to);
  expect(parent.concept.version).toBe(3);
  await expect(api.reparentConcept(to,1,from)).rejects.toMatchObject({code:'conflict'});
  const linked=await api.linkConcept(from,3,to,'prereq');
  expect(linked.concept.version).toBe(4);
  await expect(api.linkConcept(to,1,from,'prereq')).rejects.toMatchObject({code:'conflict'});
  await expect(api.linkConcept(from,4,to,'prereq')).rejects.toMatchObject({code:'conflict'});
  const removed=await api.unlinkConcept(from,4,to,'prereq');
  expect(removed.concept.version).toBe(5);
  const preview=await api.previewConceptMerge(from,to);
  expect(preview).toMatchObject({sourceVersion:5,keepVersion:1,
   impact:{childConcepts:0,incomingPrerequisites:0,outgoingPrerequisites:0,
    relatedConcepts:0,notesAndCards:0,checkpointRefs:0}});
  await expect(api.mergeConcept(from,4,to,1)).rejects.toMatchObject({code:'conflict'});
  const merged=await api.mergeConcept(from,5,to,1);
  expect(merged.mergedId).toBe(from);
  expect(merged.concept.id).toBe(to);
  expect(merged.concept.version).toBe(2);
  const final=await api.getAtlas();
  expect(final.concepts.some(c=>c.id===from)).toBe(false);
  expect(final.concepts.find(c=>c.id===to)).toBeTruthy();
 });
 it('rejects invalid scope, self-link, missing owner concept and preserves graph on conflict',async()=>{
  const api=new DemoAdapter(),graph=await api.getAtlas(),subjectId=graph.subjects[0].id;
  const a=(await api.createConcept({subjectId,name:'Graph owner a'})).concept.id;
  const snapshot=await api.getAtlas();
  await expect(api.createConcept({subjectId:'foreign-owner',name:'Fail'}))
   .rejects.toMatchObject({code:'not_found'});
  await expect(api.linkConcept(a,1,a,'related')).rejects.toMatchObject({code:'invalid'});
  await expect(api.updateConcept('wrong-owner',1,{name:'Fail'}))
   .rejects.toMatchObject({code:'not_found'});
  await expect(api.previewConceptMerge(a,a)).rejects.toMatchObject({code:'invalid'});
  expect(await api.getAtlas()).toEqual(snapshot);
 });
 it('previews conflicting relationship types in both directions and keeps both ideas',async()=>{
  const api=new DemoAdapter(),subjectId=(await api.getAtlas()).subjects[0].id;
  const source=(await api.createConcept({subjectId,name:'Conflicting source'})).concept.id;
  const keep=(await api.createConcept({subjectId,name:'Conflicting kept idea'})).concept.id;
  const third=(await api.createConcept({subjectId,name:'Conflicting endpoint'})).concept.id;
  await api.linkConcept(source,1,third,'prereq');
  await api.linkConcept(keep,1,third,'related');
  await api.linkConcept(third,1,source,'related');
  await api.linkConcept(third,2,keep,'prereq');
  const before=await api.getAtlas();
  const preview=await api.previewConceptMerge(source,keep);
  expect(preview).toMatchObject({mergeAllowed:false,protectedDependencies:{conflictingLinks:2}});
  await expect(api.mergeConcept(source,preview.sourceVersion,keep,preview.keepVersion))
   .rejects.toMatchObject({code:'conflict',message:expect.stringMatching(/conflicting relationship types/i)});
  expect(await api.getAtlas()).toEqual(before);
 });
 it.each([
  ['outgoing','prereq'],['incoming','prereq'],['outgoing','related'],['incoming','related'],
 ] as const)('preserves a direct %s %s relationship instead of merging it away',async(direction,kind)=>{
  const api=new DemoAdapter(),subjectId=(await api.getAtlas()).subjects[0].id;
  const source=(await api.createConcept({subjectId,name:'Direct source '+direction+' '+kind})).concept.id;
  const keep=(await api.createConcept({subjectId,name:'Direct kept '+direction+' '+kind})).concept.id;
  const [from,to]=direction==='outgoing'?[source,keep]:[keep,source];
  await api.linkConcept(from,1,to,kind);
  const before=await api.getAtlas(),preview=await api.previewConceptMerge(source,keep);
  expect(preview).toMatchObject({mergeAllowed:false,protectedDependencies:{directLinks:1}});
  expect(preview.impact[kind==='prereq'?direction==='outgoing'?'outgoingPrerequisites':'incomingPrerequisites':'relatedConcepts']).toBe(1);
  await expect(api.mergeConcept(source,preview.sourceVersion,keep,preview.keepVersion))
   .rejects.toMatchObject({code:'conflict',message:expect.stringMatching(/relationship between these concepts/i)});
  expect(await api.getAtlas()).toEqual(before);
 });
});

describe('N105.2 live owner-RLS command envelopes and retry',()=>{

 it('maps P0001-raised missing concepts and graph cycles to typed owner failures',async()=>{
  let errorMessage='Atlas concept not found for owner';
  const rpc=vi.fn(async()=>({data:null,error:{code:'P0001',message:errorMessage}}));
  vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({
   data:{user:{id:'owner'}},error:null})},rpc} as never);
  const api=new LiveAdapter(),id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await expect(api.updateConcept(id,1,{name:'Updated'}))
   .rejects.toMatchObject({code:'not_found'});
  errorMessage='Atlas prerequisite would create a dependency cycle';
  await expect(api.linkConcept(id,1,other,'prereq'))
   .rejects.toMatchObject({code:'conflict'});
  errorMessage='Atlas merge has conflicting relationship types. Keep both ideas and connect them with an approved alias.';
  await expect(api.mergeConcept(id,1,other,1))
   .rejects.toMatchObject({code:'conflict',message:errorMessage});
  errorMessage='Invalid Atlas command envelope';
  await expect(api.updateConcept(id,1,{name:'Bad'}))
   .rejects.toMatchObject({code:'invalid'});
  expect(rpc).toHaveBeenCalledTimes(4);
 });

 it('uses exact v1 owner-free envelopes for every write and one preview',async()=>{
  const requests:Array<Record<string,unknown>>=[];
  const rpc=vi.fn(async(_name:string,args:{p:Record<string,unknown>})=>{
   expect(_name).toBe('concepts_command');
   requests.push(structuredClone(args.p));
   if(args.p.operation==='preview_merge')
    return {data:{status:'ok',actionNo:null,changed:[],sourceVersion:3,keepVersion:4,
     impact:{childConcepts:2,incomingPrerequisites:1,outgoingPrerequisites:0,
      relatedConcepts:3,notesAndCards:1,checkpointRefs:2}},error:null};
   return {data:{status:'ok',actionNo:44,changed:[],
    concept:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',version:2,name:'Proof'}},error:null};
  });
  vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({
   data:{user:{id:'owner-from-auth'}},error:null})},rpc} as never);
  const api=new LiveAdapter(),a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await api.createConcept({subjectId:b,name:'New'});
  await api.updateConcept(a,2,{name:'Edited'});
  await api.reparentConcept(a,2,b);
  await api.linkConcept(a,2,b,'prereq');
  await api.unlinkConcept(a,2,b,'prereq');
  const preview=await api.previewConceptMerge(a,b);
  expect(preview.impact.notesAndCards).toBe(1);
  await api.mergeConcept(a,preview.sourceVersion,b,preview.keepVersion);
  expect(requests.map(p=>p.operation)).toEqual([
   'create','update','reparent','link','unlink','preview_merge','merge']);
  expect(requests.every(p=>p.schemaVersion===1&&p.resource==='concepts'&&
   typeof p.operationId==='string')).toBe(true);
  expect(new Set(requests.map(p=>p.operationId)).size).toBe(requests.length);
  expect(JSON.stringify(requests)).not.toMatch(/"user_id"|"ownerId"|"actor_id"/);
  expect(requests[6]).toMatchObject({expectedVersion:3,
   patch:{keep_id:b,keep_version:4}});
 });
 it('retries an uncertain RPC with the identical operationId and reports stale versions',async()=>{
  const envelopes:Array<Record<string,unknown>>=[];
  let attempts=0;
  const rpc=vi.fn(async(_name:string,args:{p:Record<string,unknown>})=>{
   envelopes.push(structuredClone(args.p));
   if(++attempts===1)throw Error('Failed to fetch after transaction');
   if(args.p.operation==='update'&&attempts>=3)
    return {data:{status:'conflict',reason:'Atlas concept version changed'},error:null};
   return {data:{status:'ok',actionNo:19,changed:[],
    concept:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',version:2}},error:null};
  });
  vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({
   data:{user:{id:'owner'}},error:null})},rpc} as never);
  const api=new LiveAdapter(),id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await api.updateConcept(id,1,{name:'Saved once'});
  expect(envelopes).toHaveLength(2);
  expect(envelopes[0]).toEqual(envelopes[1]);
  await expect(api.updateConcept(id,1,{name:'Stale'}))
   .rejects.toMatchObject({code:'conflict'});
 });
});


 describe('bug #1201 cross-invocation Atlas command idempotence',()=>{
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  it('replays a committed edit after two dropped replies and refuses changed intent',async()=>{
   const requests:Array<Record<string,unknown>>=[];
   const receipts=new Map<string,{status:'ok';actionNo:number;changed:[];concept:{id:string;version:number}}>();
   let actions=0,loseReplies=2;
   const rpc=vi.fn(async(_name:string,args:{p:Record<string,unknown>})=>{
    expect(_name).toBe('concepts_command');
    const envelope=structuredClone(args.p),operationId=String(envelope.operationId);
    requests.push(envelope);
    if(!receipts.has(operationId))
     receipts.set(operationId,{status:'ok',actionNo:++actions,changed:[],concept:{id,version:2}});
    if(loseReplies-->0)throw Error('Failed to fetch after database commit');
    return {data:receipts.get(operationId),error:null};
   });
   vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({
    data:{user:{id:'owner-one'}},error:null})},rpc} as never);
   const api=new LiveAdapter();
   await expect(api.updateConcept(id,1,{name:'Exactly once'}))
    .rejects.toMatchObject({code:'offline'});
   expect(requests).toHaveLength(2);
   expect(actions).toBe(1);
   await expect(api.updateConcept(id,1,{name:'Changed without acknowledgement'}))
    .rejects.toMatchObject({code:'conflict'});
   expect(requests).toHaveLength(2);
   const result=await api.updateConcept(id,1,{name:'Exactly once'});
   expect(result.actionNo).toBe(1);
   expect(requests).toHaveLength(3);
   expect(requests[0]).toEqual(requests[1]);
   expect(requests[1]).toEqual(requests[2]);
   expect(actions).toBe(1);
   await api.updateConcept(id,2,{name:'A new committed edit'});
   expect(actions).toBe(2);
   expect(requests[3].operationId).not.toBe(requests[2].operationId);
  });

  const otherMutations=[
   {name:'create',act:(api:LiveAdapter)=>api.createConcept({subjectId:other,name:'Unique proof'})},
   {name:'link',act:(api:LiveAdapter)=>api.linkConcept(id,1,other,'prereq')},
   {name:'merge',act:(api:LiveAdapter)=>api.mergeConcept(id,1,other,1)},
  ];
  for(const {name,act} of otherMutations){
   it('reuses the saved receipt for a retried '+name+' command',async()=>{
    const requests:Array<Record<string,unknown>>=[],receipts=new Map<string,number>();
    let lost=2,journalActions=0;
    const rpc=vi.fn(async(_name:string,args:{p:Record<string,unknown>})=>{
     expect(_name).toBe('concepts_command');
     requests.push(structuredClone(args.p));
     const operationId=String(args.p.operationId);
     if(!receipts.has(operationId))receipts.set(operationId,++journalActions);
     if(lost-->0)return {data:null,error:{message:'Gateway timeout after commit'}};
     return {data:{status:'ok',actionNo:receipts.get(operationId),changed:[],
      concept:{id,version:2}},error:null};
    });
    vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({
     data:{user:{id:'owner-one'}},error:null})},rpc} as never);
    const api=new LiveAdapter();
    await expect(act(api)).rejects.toMatchObject({code:'server'});
    const reply=await act(api);
    expect(reply.actionNo).toBe(1);
    expect(requests).toHaveLength(3);
    expect(requests[0]).toEqual(requests[1]);
    expect(requests[1]).toEqual(requests[2]);
    expect(journalActions).toBe(1);
   });
  }
 });


describe('bug #1209 pending Atlas create is owner-wide until acknowledged',()=>{
 it('blocks changed create payload after a lost acknowledgement, replays exact intent',async()=>{
  const subjectId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const conceptId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const receipts=new Map<string,{status:'ok';actionNo:number;changed:[];concept:{id:string;version:number}}>();
  const sent:Array<Record<string,unknown>>=[];
  let actions=0,lostReplies=2;
  const rpc=vi.fn(async(_name:string,args:{p:Record<string,unknown>})=>{
   expect(_name).toBe('concepts_command');
   const request=structuredClone(args.p);
   sent.push(request);
   const operationId=String(request.operationId);
   if(!receipts.has(operationId))
    receipts.set(operationId,{status:'ok',actionNo:++actions,changed:[],
     concept:{id:conceptId,version:1}});
   if(lostReplies-->0)throw Error('Failed to fetch after database commit');
   return {data:receipts.get(operationId),error:null};
  });
  vi.mocked(liveClient).mockReturnValue({auth:{getUser:async()=>({
   data:{user:{id:'account-one'}},error:null})},rpc} as never);
  const live=new LiveAdapter();
  const first={subjectId,name:'Lemma A',blurb:'Original proof'};
  await expect(live.createConcept(first)).rejects.toMatchObject({code:'offline'});
  expect(sent).toHaveLength(2);
  expect(actions).toBe(1);
  await expect(live.createConcept({...first,name:'Lemma B'}))
   .rejects.toMatchObject({code:'conflict'});
  await expect(live.createConcept({...first,blurb:'Edited proof'}))
   .rejects.toMatchObject({code:'conflict'});
  expect(sent).toHaveLength(2);
  const receipt=await live.createConcept({...first});
  expect(receipt.actionNo).toBe(1);
  expect(sent).toHaveLength(3);
  expect(sent[0]).toEqual(sent[1]);
  expect(sent[1]).toEqual(sent[2]);
  expect(actions).toBe(1);
  await live.createConcept({...first,name:'Lemma B'});
  expect(sent).toHaveLength(4);
  expect(sent[3].operationId).not.toBe(sent[2].operationId);
  expect(actions).toBe(2);
 });
});
