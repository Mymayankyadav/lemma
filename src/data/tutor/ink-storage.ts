import type {PadStrokes} from '../../ui/v7/ink/ink';
import type {TutorThreadView} from './manual-api';
import {imageReference, readTutorAcceptedSpans, referencedImageIds, type TutorAcceptedSpan} from '../../../supabase/functions/_shared/tutor-answer';
import {IMAGE_ONLY_ANSWER,TUTOR_ATTACHMENT_COUNT,TutorImageUnavailableError,unresolvedTutorImageIds,type TutorAttachment,type TutorDrawingInk,type TutorImageDraft} from './attachment-types';
import {authGeneration,onAccountChange} from '../authBoundary';
import {getDemoProfile,getMode,type DemoProfile} from '../mode';
import {readTutorDraftImageHolds,subscribeTutorLocalCleanup,tutorLocalScopeActive,tutorOwnerDeleted,tutorStorageOwner} from './local-storage';

export type InkDraft={
  drawingId?:string;strokes:PadStrokes;width:number;accent:boolean;queuedText?:string;
  queuedAcceptedSpans?:readonly TutorAcceptedSpan[];
  /** Unique queued delivery, replaced with its actual operation ID before sending. */
  queuedSubmissionId?:string;
  inlineImages?:true;
  editingDrawing?:TutorDrawingInk&{id:string};
  /** A durable image whose answer reference is being inserted. The working vectors survive until publication. */
  stagedDrawing?:{id:string;replacesId?:string};
  /** Encoded attachments, including finished drawings. Keep the key used by older device drafts. */
  photos:TutorImageDraft[];
  /** Fresh immutable upload ID -> local image ID. Keep editor references and Blob identity stable across retries. */
  uploadAliases?:Record<string,string>;
  /** Confirmed images awaiting the release of another composer or a newer saved answer. */
  submittedImageIds?:string[];
};
export const emptyInk:InkDraft={strokes:[],photos:[],width:3,accent:false};
export type InkRecovery={draft:InkDraft;status:'loading'|'failed'|'ready';textOnly?:true};
export type TutorInkScope=({ownerId:string;generation:number}|{profile:DemoProfile})&{pathId:string;checkpointId:string};

export const inkIssueText={
  loading:'Restoring the images in your answer…',
  failed:'The saved images could not be opened.',
  missing:'An inserted image could not be found. Remove the unavailable image or try restoring it again.',
  unavailable:'Images are unavailable here. Remove the image references to send this answer.',
  limit:'An answer can have up to three images.',
};

export function tutorInkIssue(text:string,ink?:InkRecovery):keyof typeof inkIssueText|undefined {
  const ids=referencedImageIds(text);
  if(!ink)return ids.length?'unavailable':undefined;
  if(ink.status!=='ready')return !ink.textOnly||ids.length?ink.status:undefined;
  if(!ids.length)return;
  if(ids.length>TUTOR_ATTACHMENT_COUNT)return 'limit';
  if(unresolvedTutorImageIds(text,ink.draft.photos.filter(image=>image.blob instanceof Blob&&image.blob.size>0)).length)return 'missing';
}

export function finishStagedDrawing(draft:InkDraft,id:string):InkDraft {
  const staged=draft.stagedDrawing;
  if(staged?.id!==id)return draft;
  if(!staged.replacesId)return {...draft,stagedDrawing:undefined,strokes:[],drawingId:undefined};
  const editingDrawing=draft.editingDrawing?.id===staged.replacesId?undefined:draft.editingDrawing;
  return {...draft,stagedDrawing:undefined,editingDrawing};
}

const UNREFERENCED_IMAGE_LIMIT=12;
export function keepDraftImage(draft:InkDraft,image:TutorImageDraft,referenced:readonly string[]):TutorImageDraft[] {
  return pruneDraftImages([...draft.photos.filter(item=>item.id!==image.id),image],new Set(referenced));
}

function pruneDraftImages(photos:TutorImageDraft[],keep:ReadonlySet<string>):TutorImageDraft[] {
  const recent=new Set(photos.filter(item=>!keep.has(item.id)).slice(-UNREFERENCED_IMAGE_LIMIT).map(item=>item.id));
  return photos.filter(item=>keep.has(item.id)||recent.has(item.id));
}

/** Validate a learner edit against the latest draft, after asynchronous image preparation. */
export function editInkDraft(draft:InkDraft,edit:(draft:InkDraft)=>InkDraft,referenced?:readonly string[]):InkDraft {
  if(draft.queuedText!==undefined)return draft;
  const next=edit(draft);
  const count=(referenced===undefined?next.photos.length:new Set(referenced).size)+Number(next.strokes.length>0);
  return count<=TUTOR_ATTACHMENT_COUNT?next:draft;
}

function answerIdentity(text:string,spans?:readonly TutorAcceptedSpan[]):string {
  const question=text.trim()||IMAGE_ONLY_ANSWER,offset=text.length-text.trimStart().length;
  const accepted=readTutorAcceptedSpans(question,spans?.map(span=>({...span,start:span.start-offset,end:span.end-offset})));
  return JSON.stringify([question,accepted.map(({start,end,text,source,aidId,aidVersion})=>[start,end,text,source,aidId,aidVersion])]);
}

export function removeSubmittedInk(draft:InkDraft,submitted:ReadonlySet<string>,
  answer?:{operationId?:string;question:string;acceptedSpans?:readonly TutorAcceptedSpan[]},retainedImages:readonly string[]=[]):InkDraft {
  const queued=draft.queuedText!==undefined,refs=referencedImageIds(draft.queuedText??'');
  const legacy=refs.length===0&&!draft.inlineImages;
  const queuedIds=legacy?[...new Set([...draft.photos.map(photo=>photo.id),...(draft.drawingId&&draft.strokes.length?[draft.drawingId]:[])])]:refs;
  const clearQueue=queued&&!!answer&&!!draft.queuedSubmissionId&&draft.queuedSubmissionId===answer.operationId&&
    queuedIds.length>0&&queuedIds.length===submitted.size&&queuedIds.every(id=>submitted.has(id))&&
    (!legacy||!draft.strokes.length||!!draft.drawingId)&&
    answerIdentity(draft.queuedText!,draft.queuedAcceptedSpans)===answerIdentity(answer.question,answer.acceptedSpans);
  // A later answer can reuse an already-sent image. Preserve both its text and
  // its bytes until the confirmed submission matches the queued answer itself.
  const retained=new Set(retainedImages);
  if(queued&&!clearQueue)for(const id of queuedIds)retained.add(id);
  const removable=(id:string)=>submitted.has(id)&&!retained.has(id);
  const staged=draft.stagedDrawing;
  const current=staged&&removable(staged.id)?finishStagedDrawing(draft,staged.id):draft;
  const drawing=!!current.drawingId&&removable(current.drawingId);
  const photos=current.photos.filter(photo=>!removable(photo.id));
  if(current===draft&&!drawing&&photos.length===draft.photos.length&&!clearQueue)return draft;
  return {...current,photos,...(clearQueue&&{queuedText:undefined,queuedAcceptedSpans:undefined,queuedSubmissionId:undefined}),
    ...(drawing&&{strokes:[],drawingId:undefined})};
}

const DRAFTS='drafts',DELETED_OWNERS='deleted-owners';
const accountChanged=()=>new Error('The account changed. Reopen the tutor.');
const storageUnavailable=()=>new Error('Tutor image storage is unavailable.');
const draftKey=(scope:TutorInkScope)=>('ownerId' in scope?'lemma.tutor.draft:':'lemma.demo-tutor:')+
  JSON.stringify(['ownerId' in scope?scope.ownerId:scope.profile,scope.pathId,scope.checkpointId]);

function retainedInkImages(scope:TutorInkScope,draft:InkDraft):Set<string> {
  const key=draftKey(scope)+':question',live='ownerId' in scope;
  // An opener publishes its hold before reading the saved question. A closing
  // composer saves any pending edits before releasing its hold.
  const held=live?readTutorDraftImageHolds(key):[];
  const stored=(live?localStorage:sessionStorage).getItem(key)??'';
  const refs=new Set([...referencedImageIds(stored),...(held??draft.photos.map(photo=>photo.id))]);
  if(held===null&&draft.drawingId)refs.add(draft.drawingId);
  return refs;
}

export type SubmittedInkAnswer={operationId?:string;question:string;acceptedSpans?:readonly TutorAcceptedSpan[];attachments?:readonly {id:string}[]};

/** A transcript can clean unused bytes; only a durable operation receipt can retire a queue. */
export function confirmedInkAnswers(thread:TutorThreadView,scope?:TutorInkScope):SubmittedInkAnswer[] {
 // The demo adapter persists its operation ID as turn.id; live turn IDs are separate.
 return [...thread.turns.map(turn=>scope&&'profile' in scope?{...turn.snapshot,operationId:turn.id}:turn.snapshot),
  ...[...(thread.reconciled??[]),...(thread.imageReceipts??[])]
  .filter(item=>item.operation==='start'&&item.status==='submitted')
  .map(item=>({operationId:item.operationId,question:item.text,acceptedSpans:item.acceptedSpans,attachments:item.attachments}))]
  .filter(answer=>answer.attachments?.length);
}
export function queuedInkConfirmed(draft:InkDraft,thread:TutorThreadView,scope?:TutorInkScope):boolean {
 return !!draft.queuedSubmissionId&&confirmedInkAnswers(thread,scope).some(answer=>answer.operationId===draft.queuedSubmissionId);
}

/** UUIDs have equal lengths, so accepted-span offsets and surrounding prose stay intact. */
export function remapTutorImageReferences(text:string,ids:ReadonlyMap<string,string>):string {
  return text.replace(/\[\[lemma-image:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]\]/gi,(reference,id:string)=>{
    const replacement=ids.get(id.toLowerCase());
    return replacement&&replacement.toLowerCase()!==id.toLowerCase()?imageReference(replacement):reference;
  });
}

/** Translate a confirmed server answer back to the local draft before retiring its text or images. */
export function localTutorAnswer<T extends SubmittedInkAnswer>(draft:InkDraft,answer:T):T {
  const aliases=new Map(Object.entries(draft.uploadAliases??{}));
  if(!answer.attachments?.some(image=>aliases.has(image.id)))return answer;
  return {...answer,question:remapTutorImageReferences(answer.question,aliases),
    attachments:answer.attachments.map(image=>({...image,id:aliases.get(image.id)??image.id}))};
}

function pruneUploadAliases(draft:InkDraft):InkDraft {
  if(!draft.uploadAliases)return draft;
  const present=new Set([...draft.photos.map(photo=>photo.id),draft.drawingId]);
  const entries=Object.entries(draft.uploadAliases),kept=entries.filter(([,id])=>present.has(id));
  return kept.length===entries.length?draft:{...draft,uploadAliases:kept.length?Object.fromEntries(kept):undefined};
}

export function cleanSubmittedInk(scope:TutorInkScope,draft:InkDraft,answers:readonly SubmittedInkAnswer[]=[],pendingImageIds:readonly string[]=[]):InkDraft {
  if(!answers.length&&!draft.submittedImageIds?.length)return draft;
  const ids=new Set(draft.submittedImageIds),retained=[...retainedInkImages(scope,draft),...pendingImageIds];
  let next=draft;
  for(const saved of answers){
    const answer=localTutorAnswer(draft,saved);
    if(!answer.attachments?.length)continue;
    const submitted=new Set(answer.attachments.map(image=>image.id));
    for(const id of submitted)ids.add(id);
    next=removeSubmittedInk(next,submitted,answer,retained);
  }
  if(!ids.size)return draft;
  next=removeSubmittedInk(next,ids,undefined,retained);
  const present=new Set([...next.photos.map(photo=>photo.id),next.drawingId]);
  const pending=[...ids].filter(id=>present.has(id));
  const prior=draft.submittedImageIds??[];
  if(pending.length===prior.length&&pending.every((id,index)=>id===prior[index]))return pruneUploadAliases(next);
  return pruneUploadAliases({...next,submittedImageIds:pending.length?pending:undefined});
}

/** Keep deferred copies in storage without offering them for legacy insertion in a new answer. */
export function visibleInkDraft(draft:InkDraft,held:ReadonlySet<string>):InkDraft {
  if(draft.inlineImages||draft.queuedText!==undefined||!draft.submittedImageIds?.length)return draft;
  const hide=new Set(draft.submittedImageIds.filter(id=>!held.has(id)));
  const photos=draft.photos.filter(photo=>!hide.has(photo.id));
  const drawing=!!draft.drawingId&&hide.has(draft.drawingId);
  if(!drawing&&photos.length===draft.photos.length)return draft;
  return {...draft,photos,...(drawing&&{strokes:[],drawingId:undefined})};
}

export function assertTutorInkScope(scope:TutorInkScope):void {
  if('ownerId' in scope ? !tutorLocalScopeActive(scope) : getMode()!=='demo'||getDemoProfile()!==scope.profile)throw accountChanged();
}

function openInkDb():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('lemma-tutor-ink',2);
    let blocked=false;
    request.onupgradeneeded=()=>{
      const db=request.result;
      if(!db.objectStoreNames.contains(DRAFTS))db.createObjectStore(DRAFTS);
      if(!db.objectStoreNames.contains(DELETED_OWNERS))db.createObjectStore(DELETED_OWNERS);
    };
    request.onblocked=()=>{blocked=true;reject(storageUnavailable());};
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>db.close();
      if(blocked)db.close();
      else resolve(db);
    };
    request.onerror=()=>reject(request.error??storageUnavailable());
  });
}

async function persist<T>(scope:TutorInkScope,mode:IDBTransactionMode,operation:(store:IDBObjectStore,key:string)=>IDBRequest<T>,
  change?:(value:T,store:IDBObjectStore,key:string)=>T):Promise<T> {
  assertTutorInkScope(scope);
  const live='ownerId' in scope;
  const key=draftKey(scope)+':ink';
  const db=await openInkDb();
  try {
    assertTutorInkScope(scope);
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(live?[DRAFTS,DELETED_OWNERS]:DRAFTS,mode);
      let result:T,failure:unknown;
      function guard(step:()=>void) {
        try {assertTutorInkScope(scope);step();} catch(error) {
          failure=error;
          try {tx.abort();} catch {/* Completion still checks the account before returning. */}
        }
      }
      const account=live?onAccountChange(()=>guard(()=>{})):undefined;
      const cleanup=live?subscribeTutorLocalCleanup(()=>guard(()=>{})):undefined;
      const unsubscribe=()=>{account?.();cleanup?.();};
      tx.onabort=()=>{unsubscribe();reject(failure??tx.error??storageUnavailable());};
      tx.oncomplete=()=>{
        unsubscribe();
        try {assertTutorInkScope(scope);if(failure)throw failure;resolve(result);} catch(error) {reject(error);}
      };
      function access() {
        const store=tx.objectStore(DRAFTS),request=operation(store,key);
        request.onsuccess=()=>guard(()=>{result=change?change(request.result,store,key):request.result;});
      }
      // The owner marker and draft share one transaction with deletion, including across tabs.
      guard(()=>{
        if(!live){access();return;}
        const marker=tx.objectStore(DELETED_OWNERS).get(scope.ownerId);
        marker.onsuccess=()=>guard(()=>{if(marker.result)throw accountChanged();access();});
      });
    });
  } finally {
    db.close();
  }
}

export async function removeDeletedOwnerInk(ownerId:string):Promise<void> {
  if(!tutorOwnerDeleted(ownerId))throw accountChanged();
  if(typeof indexedDB==='undefined')return;
  const db=await openInkDb();
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction([DRAFTS,DELETED_OWNERS],'readwrite'),store=tx.objectStore(DRAFTS);
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error??storageUnavailable());
      tx.objectStore(DELETED_OWNERS).put(true,ownerId);
      const keys=store.openKeyCursor();
      keys.onsuccess=()=>{
        const cursor=keys.result;
        if(!cursor)return;
        const key=cursor.primaryKey;
        if(typeof key==='string'&&key.endsWith(':ink')&&key.startsWith('lemma.tutor.draft:')&&tutorStorageOwner(key)===ownerId)store.delete(key);
        cursor.continue();
      };
    });
  } finally {db.close();}
}

function checkedInkDraft(draft:InkDraft|undefined):InkDraft {
  if(draft&&(!Array.isArray(draft.strokes)||!Array.isArray(draft.photos)||draft.photos.some(image=>typeof image?.id!=='string')))
    throw storageUnavailable();
  if (!draft) return emptyInk;
  if (!draft.queuedAcceptedSpans) return draft;
  const spans = readTutorAcceptedSpans(draft.queuedText ?? '', draft.queuedAcceptedSpans);
  return {...draft, queuedAcceptedSpans: spans.length ? spans : undefined};
}
export async function readInkDraft(scope:TutorInkScope):Promise<InkDraft> {
  return checkedInkDraft(await persist({...scope},'readonly',(store,key)=>store.get(key)));
}
export function writeInkDraft(scope:TutorInkScope,draft:InkDraft) {
  return persist({...scope},'readwrite',(store,key)=>store.put(draft,key));
}
/** Apply selective cleanup to the latest row in the same transaction as the write. */
export function updateInkDraft(scope:TutorInkScope,change:(draft:InkDraft)=>InkDraft):Promise<InkDraft> {
  return persist({...scope},'readwrite',(store,key)=>store.get(key),(raw,store,key)=>{
    const before=checkedInkDraft(raw),changed=change(before);
    if(changed===before)return before;
    const next=checkedInkDraft(changed);
    store.put(next,key);
    return next;
  });
}

/** Rebase an edit from an open composer without replacing attachments from another tab. */
export function writeInkEdit(scope:TutorInkScope,before:InkDraft,edited:InkDraft):Promise<InkDraft> {
  const fields=(Object.keys({...before,...edited}) as Array<keyof InkDraft>)
    .filter(key=>key!=='photos'&&key!=='submittedImageIds'&&key!=='uploadAliases'&&before[key]!==edited[key]);
  return updateInkDraft(scope,stored=>{
    const next:InkDraft={...stored,...Object.fromEntries(fields.map(key=>[key,edited[key]]))};
    if(before.photos===edited.photos)return pruneUploadAliases(next);
    const previous=new Map(before.photos.map(photo=>[photo.id,photo]));
    const editedIds=new Set(edited.photos.map(photo=>photo.id));
    const additions=edited.photos.filter(photo=>previous.get(photo.id)!==photo);
    const addedIds=new Set(additions.map(photo=>photo.id));
    const keep=retainedInkImages(scope,stored);
    for(const id of referencedImageIds(next.queuedText??''))keep.add(id);
    if(next.queuedText!==undefined&&!next.inlineImages)for(const photo of stored.photos)keep.add(photo.id);
    if(next.stagedDrawing)keep.add(next.stagedDrawing.id);
    const surviving=stored.photos.filter(photo=>!addedIds.has(photo.id)&&
      (!previous.has(photo.id)||editedIds.has(photo.id)||keep.has(photo.id)));
    next.photos=pruneDraftImages([...surviving,...additions],new Set([...keep,...addedIds]));
    return pruneUploadAliases(next);
  });
}
export function imageData(blob:Blob) {
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function uploadTutorImage(owner:string,file:TutorImageDraft,assertCurrent:()=>void,serverReadAt?:string):Promise<TutorAttachment> {
  const {blob,id,kind,mimeType}=file;
  const attachment={id,kind,mimeType};
  if(getMode()==='demo') return {...attachment,localData:await imageData(blob)};
  const {liveClient}=await import('../live/client');
  assertCurrent();
  const bucket=liveClient().storage.from('tutor-ink'),path=owner+'/'+file.id;
  const {error}=await bucket.upload(path,blob,{contentType:file.mimeType,upsert:false});
  assertCurrent();
  if(error){
    const existing=await bucket.info(path);
    assertCurrent();
    if(existing.error||!existing.data)throw error;
    const metadata=existing.data as {size?:number;createdAt?:string;created_at?:string};
    const created=Date.parse(metadata.createdAt??metadata.created_at??'');
    const serverCutoff=Date.parse(serverReadAt??'')-24*60*60*1000;
    // The thread read gives a lower bound on server time. Let the binding RPC
    // decide when the timestamps are unavailable or too close to the cutoff.
    if(metadata.size!==blob.size||created<serverCutoff)
      throw new TutorImageUnavailableError();
  }
  return attachment;
}

/**
 * Retry preparation/submission only on a definitive image rejection, once.
 * Persist the alias before any fresh upload so even a lost receipt can be replayed
 * verbatim and later matched to the original local answer.
 */
export async function submitTutorImages<T>(owner:string,images:readonly TutorImageDraft[],aliases:Readonly<Record<string,string>>,
  assertCurrent:()=>void,rememberAliases:(aliases:Record<string,string>)=>Promise<unknown>,
  submit:(attachments:TutorAttachment[],ids:ReadonlyMap<string,string>)=>Promise<T>,serverReadAt?:string):Promise<T> {
  const previous=new Map(Object.entries(aliases).map(([remote,local])=>[local,remote]));
  async function attempt(files:readonly TutorImageDraft[]):Promise<T> {
    assertCurrent();
    const results=await Promise.all(files.map(file=>uploadTutorImage(owner,file,assertCurrent,serverReadAt).catch((error:unknown)=>{
      // Wait for sibling uploads before renewing. Report other failures immediately.
      if(error instanceof TutorImageUnavailableError)return error;
      throw error;
    })));
    assertCurrent();
    const attachments=results.map(result=>{
      if(result instanceof TutorImageUnavailableError)throw result;
      return result;
    });
    const ids=new Map(images.map((image,index)=>[image.id.toLowerCase(),attachments[index].id]));
    return submit(attachments,ids);
  }
  try {
    return await attempt(images.map(image=>({...image,id:previous.get(image.id)??image.id})));
  } catch(error) {
    if(!(error instanceof TutorImageUnavailableError)||!images.length)throw error;
    assertCurrent();
    // The binding RPC does not identify which image is unusable. Renew the entire
    // bounded set together; never overwrite an object or omit an attachment.
    const fresh=images.map(image=>({...image,id:crypto.randomUUID()}));
    await rememberAliases(Object.fromEntries(fresh.map((file,index)=>[file.id,images[index].id])));
    assertCurrent();
    return attempt(fresh);
  }
}

export async function readTutorImage(owner:string,attachment:TutorAttachment) {
  if(getMode()==='demo'&&attachment.localData)return attachment.localData;
  const scope={ownerId:owner,generation:authGeneration()};
  const assertCurrent=()=>{if(!tutorLocalScopeActive(scope))throw accountChanged();};
  assertCurrent();
  const {liveClient}=await import('../live/client');
  assertCurrent();
  const {data,error}=await liveClient().storage.from('tutor-ink').download(owner+'/'+attachment.id);
  assertCurrent();
  if(error||!data)throw new Error('Could not open the image.');
  return URL.createObjectURL(data);
}
