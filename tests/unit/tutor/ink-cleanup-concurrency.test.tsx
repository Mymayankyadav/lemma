import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {useTutorInk} from '../../../src/features/tutor/TutorInk';
import {authGeneration,publishAuth} from '../../../src/data/authBoundary';
import {cleanSubmittedInk,confirmedInkAnswers,emptyInk,imageData,keepDraftImage,queuedInkConfirmed,readInkDraft,removeSubmittedInk,tutorInkIssue,updateInkDraft,visibleInkDraft,writeInkDraft,writeInkEdit,type InkDraft,type TutorInkScope} from '../../../src/data/tutor/ink-storage';
import {openLiveManualTutor} from '../../../src/data/tutor/live-manual';
import {openDemoManualTutor} from '../../../src/data/tutor/demo-manual';
import {holdTutorDraftImages,readTutorDraft,writeTutorLocal} from '../../../src/data/tutor/local-storage';
import {imageReference} from '../../../supabase/functions/_shared/tutor-answer';

const rpc=vi.hoisted(()=>vi.fn());
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({rpc})}));

// A transaction-shaped store: reads see the last completed write, and each
// readwrite transaction commits atomically. Separate hook instances model tabs.
function installStore(){
 const data=new Map<string,unknown>(),pending:Array<()=>void>=[];let running=false;
 const clone=(value:any):any=>value instanceof Blob?value:Array.isArray(value)?value.map(clone):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,clone(item)])):value;
 const next=()=>{running=false;const start=pending.shift();if(start){running=true;queueMicrotask(start);}};
 const db={close:vi.fn(),onversionchange:null,transaction:(_names:unknown,mode:string)=>{
  const operations:Array<()=>void>=[];let finished=false,working:Map<string,unknown>;
  const tx:any={oncomplete:null,onabort:null,error:null,abort(){if(finished)return;finished=true;tx.onabort?.();next();},objectStore:(name:string)=>({
   get:(key:string)=>request(()=>clone(working.get(name+':'+key))),
   put:(value:unknown,key:string)=>request(()=>{working.set(name+':'+key,clone(value));return key;}),
  })};
  function pump(){
   if(finished)return;const operation=operations.shift();
   if(operation){operation();queueMicrotask(pump);return;}
   finished=true;if(mode==='readwrite'){data.clear();for(const [key,value] of working)data.set(key,value);}
   tx.oncomplete?.();next();
  }
  function request(operation:()=>unknown){
   const request:any={result:undefined,onsuccess:null};
   operations.push(()=>{request.result=operation();request.onsuccess?.();});
   return request;
  }
  pending.push(()=>{working=new Map(data);pump();});
  if(!running)next();return tx;
 }};
 vi.stubGlobal('indexedDB',{open:()=>{const request:any={result:db,onsuccess:null};queueMicrotask(()=>request.onsuccess?.());return request;}});
}

let root:Root,host:HTMLElement,scope:TutorInkScope,tabs:Array<ReturnType<typeof useTutorInk>>;
function Tab({index}:{index:number}){tabs[index]=useTutorInk(scope,true);return null;}
const photo=(id:string)=>({id,kind:'photo' as const,mimeType:'image/png',blob:new Blob(['bytes:'+id],{type:'image/png'})});
beforeEach(()=>{
 localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=0');publishAuth(null);publishAuth({id:'ink-owner'});
 scope={ownerId:'ink-owner',generation:authGeneration(),pathId:'p',checkpointId:'cp'};tabs=[];installStore();rpc.mockReset();
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();publishAuth(null);vi.unstubAllGlobals();});

describe('submitted-image cleanup (#1751)',()=>{
 it.each(['cp','exam:sitting'])('BUG2103 confirms a demo image queue after closing before cleanup (%s)',async checkpointId=>{
  history.replaceState({},'','/?demo=1');
  const demoScope={profile:'default' as const,pathId:'p',checkpointId};
  const id='11111111-1111-4111-8111-111111111111',operationId='demo-image-operation';
  const answer={question:'Show my proof',selectedContext:[],attachments:[{id,kind:'photo' as const,mimeType:'image/png' as const}]};
  const queued={...emptyInk,queuedText:answer.question,queuedSubmissionId:operationId,photos:[photo(id)]};
  await writeInkDraft(demoScope,queued);
  const sender=await openDemoManualTutor(demoScope);
  expect((await sender.submit(operationId,answer)).kind).toBe('submitted');sender.close();
  const reopened=await openDemoManualTutor(demoScope),received=await reopened.resume();
  expect(received.turns[0].id).toBe(operationId);
  expect(queuedInkConfirmed(await readInkDraft(demoScope),received,demoScope)).toBe(true);
  expect(queuedInkConfirmed({...queued,queuedSubmissionId:'later-identical-attempt'},received,demoScope)).toBe(false);
  // Live turn IDs alone are never accepted as submission correlation.
  expect(queuedInkConfirmed(queued,received,scope)).toBe(false);
  await updateInkDraft(demoScope,current=>cleanSubmittedInk(demoScope,current,confirmedInkAnswers(received,demoScope)));
  expect(await readInkDraft(demoScope)).toMatchObject({queuedText:undefined,queuedSubmissionId:undefined,photos:[]});
  expect((await reopened.confirmImport(operationId,1,'reply','A saved reply')).kind).toBe('completed');
  const completed=await reopened.resume(),restored=await readInkDraft(demoScope);
  if(restored.queuedText!==undefined&&!queuedInkConfirmed(restored,completed,demoScope))await reopened.submit('duplicate-attempt',answer);
  expect((await reopened.resume()).turns).toHaveLength(1);
  reopened.close();
 });
 it('BUG2103 retains confirmation when a stale tab repeats no-op cleanup of a surviving legacy queue',async()=>{
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  const operationId='legacy-confirmed-operation',question='Proof with a diagram';
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  const answer={question,selectedContext:[],attachments:[{id:first,kind:'photo' as const,mimeType:'image/png' as const}]};
  const saved={head:{threadId:'thread',lastSequence:1,pendingTurnId:null},turns:[],recoveredDrafts:[],canSubmit:true};
  rpc.mockImplementation(async(name,args)=>({data:name==='tutor_thread_state'?saved:
   {operationId:args.p_command.operationId,status:'submitted'},error:null,status:200}));
  const api=openLiveManualTutor(scope);
  await api.submit(operationId,answer,0);
  // A peer appended its photo while the original legacy answer was in flight.
  await writeInkDraft(scope,{...emptyInk,queuedText:question,queuedSubmissionId:operationId,photos:[photo(first),photo(second)]});
  const answers=confirmedInkAnswers(await api.resume());
  await act(async()=>{await tabs[0].update(current=>cleanSubmittedInk(scope,current,answers),{latestStored:true});});
  expect(await readInkDraft(scope)).toMatchObject({queuedSubmissionId:operationId,submittedImageIds:[first]});
  expect(tabs[1].snapshot().draft.queuedSubmissionId).toBeUndefined();
  let committed:unknown;
  await act(async()=>{committed=await tabs[1].update(current=>cleanSubmittedInk(scope,current,answers),{latestStored:true});});
  // No-op cleanup deliberately leaves the tab's visible projection alone.
  // Receipt retirement needs the canonical row that the transaction inspected.
  expect(tabs[1].snapshot().draft.queuedSubmissionId).toBeUndefined();
  expect(committed).toMatchObject({queuedSubmissionId:operationId,submittedImageIds:[first]});
  for(const answer of answers)if(answer.operationId&&answer.operationId!==(committed as InkDraft).queuedSubmissionId)api.acknowledgeImages!(answer.operationId);
  api.close();
  const reopened=openLiveManualTutor(scope),received=await reopened.resume(undefined,true);
  expect(queuedInkConfirmed(await readInkDraft(scope),received)).toBe(true);
  expect((await readInkDraft(scope)).photos.map(image=>image.id)).toEqual([first,second]);
  expect(rpc.mock.calls.filter(([,args])=>args.p_command?.operation==='start')).toHaveLength(1);
  reopened.close();
 });
 it('BUG2103 retains an uncorrelated legacy queue when an old transcript has identical content',()=>{
  const id='11111111-1111-4111-8111-111111111111',question='A proof with a diagram';
  const draft={...emptyInk,photos:[photo(id)],queuedText:question};
  expect(removeSubmittedInk(draft,new Set([id]),{question})).toBe(draft);
  expect(removeSubmittedInk(draft,new Set([id]),{question,operationId:'old-attempt'})).toBe(draft);
 });
 it('BUG2103 keeps an identical later queued delivery through an old receipt and its replay',async()=>{
  const id='11111111-1111-4111-8111-111111111111',question='Let '+imageReference(id);
  const acceptedSpans=[{start:0,end:3,text:'Let',source:'tutor' as const}];
  const queued={...emptyInk,inlineImages:true as const,photos:[photo(id)],queuedText:question,
   queuedAcceptedSpans:acceptedSpans,queuedSubmissionId:'later-delivery'};
  await writeInkDraft(scope,queued);
  const receipt={operationId:'older-delivery',question,acceptedSpans,attachments:[{id}]};
  for(let replay=0;replay<2;replay++)await updateInkDraft(scope,current=>cleanSubmittedInk(scope,current,[receipt]));
  const kept=await readInkDraft(scope);
  expect(kept.queuedText).toBe(question);
  expect(kept.queuedAcceptedSpans).toEqual(acceptedSpans);
  expect(kept.photos.map(image=>image.id)).toEqual([id]);
  expect(await imageData(kept.photos[0].blob)).toBe(await imageData(queued.photos[0].blob));
  await updateInkDraft(scope,current=>cleanSubmittedInk(scope,current,[{...receipt,operationId:'later-delivery'}]));
  expect(await readInkDraft(scope)).toMatchObject({photos:[],queuedText:undefined,queuedAcceptedSpans:undefined,queuedSubmissionId:undefined});
 });
 it('keeps a peer’s unsent question and image bytes after a late receipt and its replay',async()=>{
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  const key='lemma.tutor.draft:'+JSON.stringify(['ink-owner','p','cp'])+':question';
  const owner={ownerId:'ink-owner',generation:authGeneration()};
  const original='Submitted '+imageReference(first),newer='Unsent '+imageReference(second);
  await writeInkDraft(scope,{...emptyInk,inlineImages:true,photos:[photo(first)]});
  writeTutorLocal(owner,key,original);
  // Separate composer snapshots of the same durable row, before the receipt.
  const [sender,peer]=await Promise.all([readInkDraft(scope),readInkDraft(scope)]);
  const receipt={question:original,attachments:[{id:first}]};
  await writeInkEdit(scope,peer,{...peer,photos:[...peer.photos,photo(second)]});
  writeTutorLocal(owner,key,newer);
  expect(sender.photos.map(item=>item.id)).toEqual([first]);
  expect((await readInkDraft(scope)).photos.map(item=>item.id)).toEqual([first,second]);
  await updateInkDraft(scope,current=>cleanSubmittedInk(scope,current,[receipt]));
  // Transcript reconciliation can deliver the same confirmation again.
  await updateInkDraft(scope,current=>cleanSubmittedInk(scope,current,[receipt]));
  const recovered=await readInkDraft(scope);
  expect(readTutorDraft(key)).toBe(newer);
  expect(recovered.photos.map(item=>item.id)).toEqual([second]);
  expect(await imageData(recovered.photos[0].blob)).toBe(await imageData(photo(second).blob));
  expect(tutorInkIssue(newer,{draft:recovered,status:'ready'})).toBeUndefined();
 });
 it('applies receipt cleanup through a stale composer and restores the peer image in a reopened composer',async()=>{
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  const key='lemma.tutor.draft:'+JSON.stringify(['ink-owner','p','cp'])+':question';
  const owner={ownerId:'ink-owner',generation:authGeneration()};
  const original='Submitted '+imageReference(first),newer='Unsent '+imageReference(second);
  await writeInkDraft(scope,{...emptyInk,inlineImages:true,photos:[photo(first)]});
  writeTutorLocal(owner,key,original);
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  const receipt={question:original,attachments:[{id:first}]};
  await act(async()=>{await tabs[1].update(current=>({...current,photos:[...current.photos,photo(second)]}));});
  writeTutorLocal(owner,key,newer);
  expect(tabs[0].draft.photos.map(item=>item.id)).toEqual([first]);
  expect((await readInkDraft(scope)).photos.map(item=>item.id)).toEqual([first,second]);
  await act(async()=>{await tabs[0].update(current=>cleanSubmittedInk(scope,current,[receipt]),{latestStored:true});});
  expect(tabs[0].draft.photos.map(item=>item.id)).toEqual([second]);
  await act(async()=>root.render(<Tab key="reopened" index={2}/>));
  await vi.waitFor(()=>expect(tabs[2]?.ready).toBe(true));
  expect(readTutorDraft(key)).toBe(newer);
  expect(tabs[2].draft.photos.map(item=>item.id)).toEqual([second]);
  expect(await imageData(tabs[2].draft.photos[0].blob)).toBe(await imageData(photo(second).blob));
  expect(tutorInkIssue(newer,tabs[2].snapshot())).toBeUndefined();
 });
 it('preserves photos written by another tab during an ordinary scratch edit',async()=>{
  await writeInkDraft(scope,{...emptyInk,photos:[photo('A')]});
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  await act(async()=>{await tabs[1].update(current=>({...current,photos:[...current.photos,photo('B')]}));});
  const strokes=[[{x:12,y:14},{x:22,y:24}]];
  await act(async()=>{await tabs[0].update(current=>({...current,strokes}));});
  const saved=await readInkDraft(scope);
  expect(saved.strokes).toEqual(strokes);
  expect(saved.photos.map(item=>item.id)).toEqual(['A','B']);
  expect(await imageData(saved.photos[1].blob)).toBe(await imageData(photo('B').blob));
 });
 it('does not restore submitted bytes from a stale tab during a later scratch edit',async()=>{
  await writeInkDraft(scope,{...emptyInk,photos:[photo('A')]});
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  await act(async()=>{await tabs[0].update(current=>removeSubmittedInk(current,new Set(['A'])),{latestStored:true});});
  expect(tabs[1].draft.photos.map(item=>item.id)).toEqual(['A']);
  await act(async()=>{await tabs[1].update(current=>({...current,width:5}));});
  expect(await readInkDraft(scope)).toMatchObject({width:5,photos:[]});
 });
 it('keeps a peer’s saved attachment while pruning old unreferenced photos',async()=>{
  const retained='11111111-1111-4111-8111-111111111111';
  await writeInkDraft(scope,{...emptyInk,inlineImages:true,photos:[photo(retained),...Array.from({length:11},(_,index)=>photo('orphan-'+index))]});
  await act(async()=>root.render(<Tab index={0}/>));
  await vi.waitFor(()=>expect(tabs[0].ready).toBe(true));
  localStorage.setItem('lemma.tutor.draft:'+JSON.stringify(['ink-owner','p','cp'])+':question','Peer proof '+imageReference(retained));
  await act(async()=>{await tabs[0].update(current=>({...current,photos:keepDraftImage(current,photo('newest'),[])}));});
  const saved=await readInkDraft(scope);
  expect(saved.photos.map(item=>item.id)).toEqual([retained,...Array.from({length:11},(_,index)=>'orphan-'+index),'newest']);
  expect(await imageData(saved.photos[0].blob)).toBe(await imageData(photo(retained).blob));
 });
 it('removes only the submitted image from the latest durable draft, preserving a newer tab image and bytes',async()=>{
  await writeInkDraft(scope,{...emptyInk,photos:[photo('A')]});
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  await act(async()=>{await tabs[1].update(current=>({...current,photos:[...current.photos,photo('B')]}));});
  expect(tabs[0].draft.photos.map(item=>item.id)).toEqual(['A']);
  await act(async()=>{
   await (tabs[0].update as any)((current:InkDraft)=>removeSubmittedInk(current,new Set(['A'])),{latestStored:true});
  });
  const saved=await readInkDraft(scope);
  expect(saved.photos.map(item=>item.id)).toEqual(['B']);
  expect(await imageData(saved.photos[0].blob)).toBe('data:image/png;base64,Ynl0ZXM6Qg==');
  expect(tabs[0].draft.photos.map(item=>item.id)).toEqual(['B']);
 });
 it('keeps the second tab drawing state while deleting an older submitted image',async()=>{
  await writeInkDraft(scope,{...emptyInk,photos:[photo('A')]});
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  const strokes=[[{x:12,y:14},{x:22,y:24}]];
  await act(async()=>{await tabs[1].update(current=>({...current,strokes,drawingId:'new-drawing'}));});
  await act(async()=>{await (tabs[0].update as any)((current:InkDraft)=>removeSubmittedInk(current,new Set(['A'])),{latestStored:true});});
  expect(await readInkDraft(scope)).toMatchObject({photos:[],strokes,drawingId:'new-drawing'});
 });
 it('retains a newer queued answer and accepted wording until its own image is submitted',async()=>{
  const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222';
  const queuedText='Let '+imageReference(second);
  const queuedAcceptedSpans=[{start:0,end:3,text:'Let',source:'tutor' as const}];
  await writeInkDraft(scope,{...emptyInk,inlineImages:true,photos:[photo(first)]});
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  await act(async()=>{await tabs[1].update(current=>({...current,photos:[...current.photos,photo(second)],queuedText,queuedAcceptedSpans,queuedSubmissionId:'queued-attempt'}));});
  await act(async()=>{await tabs[0].update(current=>removeSubmittedInk(current,new Set([first])),{latestStored:true});});
  const saved=await readInkDraft(scope);
  expect(saved.photos.map(item=>item.id)).toEqual([second]);
  expect(saved.queuedText).toBe(queuedText);
  expect(saved.queuedAcceptedSpans).toEqual(queuedAcceptedSpans);
  expect(tabs[0].draft.queuedText).toBe(queuedText);
  await act(async()=>{await tabs[0].update(current=>removeSubmittedInk(current,new Set([second]),{operationId:'queued-attempt',question:queuedText,acceptedSpans:queuedAcceptedSpans}),{latestStored:true});});
  expect(await readInkDraft(scope)).toMatchObject({photos:[],queuedText:undefined,queuedAcceptedSpans:undefined});
 });
 it.each(['text','provenance'])('preserves a newer queued answer that reuses the sent image but changes its %s',async change=>{
  const id='11111111-1111-4111-8111-111111111111',original='Let '+imageReference(id);
  const queuedText=(change==='text'?'New ':'Let ')+imageReference(id);
  const queuedAcceptedSpans=[{start:0,end:3,text:queuedText.slice(0,3),source:'tutor' as const}];
  const submitted={operationId:'queued-attempt',question:original,acceptedSpans:[{start:0,end:3,text:'Let',source:'word' as const}]};
  await writeInkDraft(scope,{...emptyInk,inlineImages:true,photos:[photo(id)]});
  await act(async()=>root.render(<><Tab index={0}/><Tab index={1}/></>));
  await vi.waitFor(()=>expect(tabs.every(tab=>tab.ready)).toBe(true));
  await act(async()=>{await tabs[1].update(current=>({...current,queuedText,queuedAcceptedSpans,queuedSubmissionId:'queued-attempt'}));});
  await act(async()=>{await tabs[0].update(current=>removeSubmittedInk(current,new Set([id]),submitted),{latestStored:true});});
  const saved=await readInkDraft(scope);
  expect(saved.photos.map(item=>item.id)).toEqual([id]);
  expect(saved.queuedText).toBe(queuedText);
  expect(saved.queuedAcceptedSpans).toEqual(queuedAcceptedSpans);
  expect(await imageData(saved.photos[0].blob)).toBe(await imageData(photo(id).blob));
  await act(async()=>{await tabs[0].update(current=>removeSubmittedInk(current,new Set([id]),
   {operationId:'queued-attempt',question:queuedText,acceptedSpans:queuedAcceptedSpans}),{latestStored:true});});
  expect(await readInkDraft(scope)).toMatchObject({photos:[],queuedText:undefined,queuedAcceptedSpans:undefined});
 });
 it('recognizes the confirmed answer after transcript whitespace and accepted-span normalization',()=>{
  const id='11111111-1111-4111-8111-111111111111',question='Let '+imageReference(id);
  const draft={...emptyInk,inlineImages:true as const,photos:[photo(id)],queuedText:'  '+question+'  ',queuedSubmissionId:'normalized-attempt',
   queuedAcceptedSpans:[{start:2,end:5,text:'Let',source:'tutor' as const}]};
  expect(removeSubmittedInk(draft,new Set([id]),{operationId:'normalized-attempt',question,
   acceptedSpans:[{start:0,end:3,text:'Let',source:'tutor'}]})).toMatchObject({
   photos:[],queuedText:undefined,queuedAcceptedSpans:undefined,
  });
 });
 it('preserves a legacy queued answer whose images are a subset of an earlier submission',()=>{
  const id='11111111-1111-4111-8111-111111111111',removed='22222222-2222-4222-8222-222222222222';
  const question='A proof with a diagram';
  const draft={...emptyInk,photos:[photo(id)],queuedText:question,queuedSubmissionId:'legacy-attempt'};
  expect(removeSubmittedInk(draft,new Set([id,removed]),{operationId:'legacy-attempt',question})).toBe(draft);
  expect(removeSubmittedInk(draft,new Set([id]),{operationId:'legacy-attempt',question})).toMatchObject({photos:[],queuedText:undefined});
 });
 it('keeps a peer’s legacy photos without offering them to the sender again',async()=>{
  const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
  const question='Proof with two legacy photos';
  const key='lemma.tutor.draft:'+JSON.stringify(['ink-owner','p','cp'])+':question';
  const owner={ownerId:'ink-owner',generation:authGeneration()};
  const sender=holdTutorDraftImages(owner,key),peer=holdTutorDraftImages(owner,key);
  sender.keep([]);peer.keep(ids);
  try {
   const queued={...emptyInk,queuedText:question,queuedSubmissionId:'legacy-attempt',photos:ids.map(photo)};
   const confirmed=cleanSubmittedInk(scope,queued,[{operationId:'legacy-attempt',question,attachments:ids.map(id=>({id}))}]);
   expect(confirmed).toMatchObject({queuedText:undefined,submittedImageIds:ids});
   expect(visibleInkDraft(confirmed,new Set()).photos).toEqual([]);
   const kept=visibleInkDraft(confirmed,new Set(ids));
   expect(kept.photos.map(item=>item.id)).toEqual(ids);
   expect(await Promise.all(kept.photos.map(item=>imageData(item.blob))))
    .toEqual(await Promise.all(queued.photos.map(item=>imageData(item.blob))));
   peer.close();
   expect(cleanSubmittedInk(scope,confirmed)).toMatchObject({photos:[],submittedImageIds:undefined});
  }finally {sender.close();peer.close();}
 });
 it('rejects cleanup after an account generation changes',async()=>{
  await writeInkDraft(scope,{...emptyInk,photos:[photo('A')]});
  await act(async()=>root.render(<Tab index={0}/>));await vi.waitFor(()=>expect(tabs[0].ready).toBe(true));
  publishAuth(null);publishAuth({id:'ink-owner'});
  await expect((tabs[0].update as any)((current:InkDraft)=>removeSubmittedInk(current,new Set(['A'])),{latestStored:true})).rejects.toThrow('account changed');
  const currentScope={...scope,generation:authGeneration()};
  expect((await readInkDraft(currentScope)).photos.map(item=>item.id)).toEqual(['A']);
 });
});
