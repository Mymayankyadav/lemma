import {getTaskApi,type TaskRecord} from '../../data/tasks';
import {getQuickCaptureApi,type QuickCapture,type CaptureUndo} from '../../data/quick-captures';
import {quickCaptureId} from '../../data/quick-captures/model';
import {authGeneration,onAccountChange} from '../../data/authBoundary';
import {forgetIntake,Intake,intakeMounted,pinIntakes,retainForBack} from '../../data/attachments/intake';
import {recentSession,recentSessionForMountedView} from '../../ui/v7/recentScope';
import {captureFiles} from '../attachments/adapters/capture';

type Kind='task'|'note';
export type Saved={kind:'task';item:TaskRecord}|{kind:'note';item:QuickCapture};
export type Draft={
  session:string; query:string; kind:Kind; text:string; id:string;
  refs:readonly string[]; fileIds:string[]; uncertain:boolean;
  saved?:Saved; pending?:Promise<Saved>;
  /** An Undo without a clear answer. The item may be gone, so this text is the only copy. */
  undoUnsure?:boolean;
  /** Stays the same while one draft is edited. */
  key:string;
  /** The files of this draft. No other draft may take them. */
  intake?:Intake;
  /** 'field': the text is still the one in the search field. 'files': only files, beside a search. */
  from?:'field'|'files';
  /** The Search visit that saved it. Its receipt belongs to that visit. */
  visit?:string;
};

// Keep edited drafts for this owner generation, newest first. Never serialize them.
let kept:readonly Draft[]=[];
function keep(next:readonly Draft[]) {
  kept=next;
  pinIntakes(kept.flatMap(draft=>draft.intake??[]));
}
// The first confirmation of the restored owner keeps their drafts.
onAccountChange(()=>keep(authGeneration()>1?[]:kept.filter(draft=>draft.session===recentSessionForMountedView())));
const files=(intake?:Intake)=>intake?.current()?intake.get():undefined;
const hasFiles=(intake?:Intake)=>!!files(intake)?.items.length;
export const fileCount=(draft:Draft)=>files(draft.intake)?.items.length||draft.refs.length;
const settled=(draft:Draft)=>!!draft.saved&&!draft.undoUnsure;
export const unsavedDrafts=(session:string)=>kept.filter(draft=>draft.session===session&&
  // Files that the Money lock cleared leave a notice, so their draft stays until it is opened.
  (draft.undoUnsure||!draft.saved&&(!!draft.text.trim()||hasFiles(draft.intake)||!!draft.refs.length&&!!files(draft.intake)?.notice)));
type Request={session:string;query:string;intake?:Intake;visit?:string};
/** The kept draft of this request. A draft with files is only reached through its own selection. */
export function keptDraft({session,query,intake,visit}:Request) {
  const same=kept.filter(draft=>draft.session===session&&draft.query===query&&(!settled(draft)||draft.visit===visit));
  return same.find(draft=>draft.intake===intake)??(hasFiles(intake)?undefined:same.find(draft=>!hasFiles(draft.intake)));
}
export function freshDraft({session,query,intake,visit}:Request,kind:Kind,text:string,refs:readonly string[],previous?:Draft):Draft {
  return {session,query,intake,visit,kind,text,id:quickCaptureId(),refs,fileIds:refs.map(()=>quickCaptureId()),uncertain:false,
    key:previous?.key??quickCaptureId()};
}
export function restoreDraft(session:string,query:string,kind:Kind,text:string,refs:readonly string[],intake?:Intake,visit?:string) {
  const request={session,query,intake,visit},previous=keptDraft(request);
  if(previous && (previous.pending || previous.saved || sameRefs(previous,refs)))return previous;
  return freshDraft(request,previous?.kind??kind,previous?.text??text,refs,previous);
}
export function sameRefs(draft:Draft,refs:readonly string[]) {
  return draft.refs.length===refs.length&&refs.every((ref,index)=>draft.refs[index]===ref);
}
export function retainDraft(draft:Draft) {
  if(draft.session!==recentSessionForMountedView())return;
  // Only the latest receipt can be shown again. Other unsaved text stays.
  keep([draft,...kept.filter(other=>other.key!==draft.key&&!settled(other))]);
}
export function clearDraft(draft:Draft) {keep(kept.filter(other=>other.key!==draft.key));}
export function discardDraft(draft:Draft) {
  clearDraft(draft);
  if(draft.intake&&!intakeMounted(draft.intake))forgetIntake(draft.intake);
}
/** Done. A task takes no files. A note owns only the selection used for its receipt. */
export function finishDraft(draft:Draft) {
  if(draft.saved?.kind==='note'&&draft.intake?.current()){
    for(const item of draft.intake.get().items)if(draft.refs.includes(item.ref))draft.intake.remove(item.ref);
  }
  clearDraft(draft);
}
/** The bar shows this draft again, with its own files. */
export function openDraft(draft:Draft) {
  if(!draft.intake?.current())draft.intake=new Intake();
  retainForBack(draft.intake);
  if(draft.from)clearDraft(draft);else keep([...kept]);
  return draft.intake;
}
/** The request leaves the bar, because Search closes or shows another one. Its text and files stay together.
 * Returns whether the selection now belongs to a kept draft. */
export function leaveDraft(request:Request&{capture?:{kind:Kind;text:string};closing?:boolean;away?:boolean;handed?:boolean}) {
  const {intake,capture,closing,away,handed}=request,items=files(intake)?.items??[],refs=items.map(item=>item.ref);
  const shown=capture&&keptDraft(request);
  if(shown&&settled(shown)){
    if(!away)finishDraft(shown);
  }else if(shown){
    const next=shown.pending||shown.saved||sameRefs(shown,refs)?shown:
      {...freshDraft(request,shown.kind,shown.text,refs,shown),from:shown.from};
    next.intake=intake;
    keep(kept.map(draft=>draft===shown?next:draft));
  }else if(capture&&closing&&(capture.text.trim()||refs.length)){
    retainDraft({...freshDraft(request,capture.kind,capture.text,refs),from:'field'});
  }
  const held=()=>!!intake&&kept.some(draft=>draft.intake===intake);
  if(closing&&!handed&&!held()&&hasFiles(intake))retainDraft({...freshDraft({...request,query:capture?'':request.query},'note','',refs),from:'files'});
  return held();
}
/** The bar still has, or has again, a request that was typed in the field. It goes on there. */
export function continueDraft({session,query,intake}:Request) {
  const draft=kept.find(item=>item.from&&item.session===session&&
    (intake&&item.intake===intake||item.query===query&&!hasFiles(item.intake)&&!hasFiles(intake)));
  if(draft)clearDraft(draft);
}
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
