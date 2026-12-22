import {getTaskApi,type TaskRecord} from '../../data/tasks';
import {getQuickCaptureApi,type QuickCapture,type CaptureUndo} from '../../data/quick-captures';
import {quickCaptureId} from '../../data/quick-captures/model';
import {onAccountChange} from '../../data/authBoundary';
import {retainForBack,type Intake} from '../../data/attachments/intake';
import {recentSession} from '../../ui/v7/recentScope';
import {captureFiles} from '../attachments/adapters/capture';

type Kind='task'|'note';
export type Saved={kind:'task';item:TaskRecord}|{kind:'note';item:QuickCapture};
export type Draft={
  session:string; query:string; kind:Kind; text:string; id:string;
  refs:readonly string[]; fileIds:string[]; uncertain:boolean;
  saved?:Saved; pending?:Promise<Saved>;
  /** An Undo without a clear answer. The item may be gone, so this text is the only copy. */
  undoUnsure?:boolean;
};

// Keep edited drafts for this owner generation, newest first. Never serialize them.
let kept:readonly Draft[]=[];
let keptSelection:string|undefined;
onAccountChange(()=>{kept=[];keptSelection=undefined;});
export const unsavedDrafts=(session:string)=>kept.filter(draft=>draft.session===session&&
  (draft.undoUnsure||!draft.saved&&(!!draft.text.trim()||!!draft.refs.length)));
/** The files beside an unsaved draft stay with it when Search closes. */
export function keepSelection(session:string,intake:Intake) {
  keptSelection=undefined;
  if(!intake.get().items.length||!unsavedDrafts(session).length)return;
  retainForBack(intake);keptSelection=intake.draftId;
}
export const selectionFor=(session:string)=>unsavedDrafts(session).length?keptSelection:undefined;
export function freshDraft(session:string,query:string,kind:Kind,text:string,refs:readonly string[]):Draft {
  return {session,query,kind,text,id:quickCaptureId(),refs,fileIds:refs.map(()=>quickCaptureId()),uncertain:false};
}
export function restoreDraft(session:string,query:string,kind:Kind,text:string,refs:readonly string[]) {
  const previous=kept.find(draft=>draft.session===session&&draft.query===query);
  if(previous && (previous.pending || previous.saved || sameRefs(previous,refs)))return previous;
  return freshDraft(session,query,previous?.kind??kind,previous?.text??text,refs);
}
export function sameRefs(draft:Draft,refs:readonly string[]) {
  return draft.refs.length===refs.length&&refs.every((ref,index)=>draft.refs[index]===ref);
}
export function retainDraft(draft:Draft) {
  if(draft.session!==recentSession())return;
  // Only the latest receipt can be shown again. Other unsaved text stays.
  kept=[draft,...kept.filter(other=>other.query!==draft.query&&(!other.saved||other.undoUnsure))];
}
export function clearDraft(draft:Draft) {kept=kept.filter(other=>other!==draft);}
function assertOwner(draft:Draft) {
  if(draft.session!==recentSession())throw Error('The account changed.');
}
async function reconcile(draft:Draft):Promise<Saved|undefined> {
  assertOwner(draft);
  if(draft.kind==='task'){
    const api=getTaskApi();
    if(!api.createdTask)throw Error('Check Tasks.');
    const item=await api.createdTask(draft.id);
    assertOwner(draft);
    if(item)return {kind:'task',item};
  }else{
    const page=await getQuickCaptureApi().listOpen(50);
    assertOwner(draft);
    const item=page.items.find(row=>row.id===draft.id);
    if(item)return {kind:'note',item};
  }
}
export async function saveDraft(draft:Draft,intake:Intake|undefined,current:()=>boolean,checking:()=>void) {
  if(draft.pending)return draft.pending;
  if(draft.saved)return draft.saved;
  async function commit():Promise<Saved> {
    assertOwner(draft);
    if(draft.uncertain){
      checking();
      const saved=await reconcile(draft);
      if(saved)return saved;
    }
    const revision=intake?.get().revision;
    const files=intake&&revision!==undefined?await captureFiles(intake,revision,draft.fileIds):[];
    if(!current()||files.length!==draft.refs.length||
      (intake&&(!intake.current()||!sameRefs(draft,intake.get().items.map(item=>item.ref))))||
      (draft.kind==='task'&&files.length))throw Error('Check the draft.');
    assertOwner(draft);
    try {
      if(draft.kind==='task'){
        const {record}=await getTaskApi().createTask({title:draft.text,operationId:draft.id});
        return {kind:'task',item:record};
      }
      const item=await getQuickCaptureApi().save({id:draft.id,body:draft.text,files});
      return {kind:'note',item};
    }catch(error){
      draft.uncertain=true;
      checking();
      const saved=await reconcile(draft);
      if(saved)return saved;
      throw error;
    }
  }
  retainDraft(draft);
  draft.pending=commit().then(result=>{
    assertOwner(draft);
    draft.uncertain=false;draft.saved=result;
    return result;
  }).finally(()=>{draft.pending=undefined;});
  return draft.pending;
}

export async function undoDraft(draft:Draft,saved:Saved):Promise<CaptureUndo> {
  assertOwner(draft);
  if(saved.kind==='task'){
    const api=getTaskApi(),read=async()=>{const item=await api.getTask(saved.item.id);assertOwner(draft);return item;};
    const item=await read();
    if(!item)return 'removed';
    if(item.version!==saved.item.version||item.title!==saved.item.title||item.version!==1)return 'changed';
    try{await api.deleteTask(item.id,item.version);}
    catch(error){if(await read())throw error;}
    assertOwner(draft);
    return 'removed';
  }
  const api=getQuickCaptureApi(),{items}=await api.listOpen(50);
  assertOwner(draft);
  const item=items.find(entry=>entry.id===saved.item.id);
  // A lost reply can follow a completed removal. Only a fresh read can say that the note is gone.
  const gone=async()=>{
    const left=api.read?await api.read(saved.item.id):saved.item;
    assertOwner(draft);
    return !left;
  };
  const removed=():CaptureUndo=>saved.item.attachments.length?'cleanup':'removed';
  if(!item&&await gone())return removed();
  if(!item||item.status!=='open'||item.version!==1||item.version!==saved.item.version||
    item.body!==saved.item.body||JSON.stringify(item.attachments)!==JSON.stringify(saved.item.attachments))return 'changed';
  if(!api.undoCreate)throw Error('Undo unavailable.');
  let result:CaptureUndo;
  try{result=await api.undoCreate(saved.item);}
  catch(error){
    if(!await gone())throw error;
    result=removed();
  }
  assertOwner(draft);
  return result;
}
