import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type ChangeEvent} from 'react';
import {Camera,FileText,ImagePlus,Paperclip,X} from 'lucide-react';
import {getQuickCaptureApi,type QuickCapture,type QuickCaptureDraftFile} from '../../data/quick-captures';
import {attachmentSummary,quickCaptureId,quickCaptureName,quickCaptureProblem,QUICK_CAPTURE_FILE_LIMIT} from '../../data/quick-captures/model';
import {Button} from '../../ui/v7/Controls';
import {isFlagOn} from '../../flags';
import {CaptureOutcome,type CaptureCounts} from '../../features/proposals/CaptureOutcome';
import {readCaptureCounts} from '../../data/ai-inbox';
import {authGeneration,onAccountChange} from '../../data/authBoundary';
import {captureSettingsOwner,settingsOwnerClient} from '../../features/settings/v8/settingsOwnerWrite';
import {useToast} from '../../ui/Toast';
import {recentSessionForMountedView} from '../../ui/v7/recentScope';
import {captureFiles} from '../../features/attachments/adapters/capture';
import {AttachmentRow,useIntake} from '../../features/attachments/AttachmentRow';
import {propose,forgetIntake,webInputs} from '../../data/attachments/intake';
import {OverlayFrame} from './LazyOverlay';

type Waiting=
 | {status:'loading';rows:number}
 | {status:'error'|'empty'}
 | {status:'ready';items:QuickCapture[];total:number;counts:Map<string,CaptureCounts>};
type Draft=QuickCaptureDraftFile&{preview:string|null};
const size=(bytes:number)=>bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' KB':(bytes/1024/1024).toFixed(1)+' MB';

/** N303 (Owner): Quick capture. Type, take a photo or add files; it is saved as it is for an agent to sort later. */
export default function QuickCaptureSheet({onClose,initialBody,captureNotice,draftId,onSaved}:{onClose:()=>void;initialBody?:string;captureNotice?:string;draftId?:string;onSaved?:(item:QuickCapture)=>void}){
 const notify=useToast();
 const editor=useRef<HTMLTextAreaElement>(null);
 const intakeEnabled=isFlagOn('fileIntake');
 const {draft,state:selection}=useIntake(intakeEnabled,draftId,QUICK_CAPTURE_FILE_LIMIT);
 const proposal=propose(selection.items,'capture');
 const [body,setBody]=useState(initialBody??''),[files,setFiles]=useState<Draft[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const [revision,setRevision]=useState(0);
 const aiEnabled=isFlagOn('aiInbox');
 const [list,setList]=useState<{generation:number;revision:number;aiEnabled:boolean;value:Waiting}|null>(null);
 const waiting:Waiting=list?.generation===generation&&list.revision===revision&&list.aiEnabled===aiEnabled
  ?list.value:{status:'loading',rows:3};
 // One id per draft, so a retry after a lost reply saves the same capture once.
 const [id,setId]=useState(quickCaptureId);
 const camera=useRef<HTMLInputElement>(null),photos=useRef<HTMLInputElement>(null),others=useRef<HTMLInputElement>(null);
 const latest=useRef(files);
 latest.current=files;
 useEffect(()=>()=>{for(const item of latest.current)if(item.preview)URL.revokeObjectURL(item.preview);},[]);
 const refresh=()=>setRevision(value=>value+1);
 useEffect(()=>{
  let current=true;
  const publish=(value:Waiting)=>{if(current)setList({generation,revision,aiEnabled,value});};
  async function load(){
   const api=getQuickCaptureApi();
   const scope=captureSettingsOwner();
   const {items,total}=await api.listOpen(3);
   if(!current)return;
   if(!total){publish({status:'empty'});return;}
   const counts=new Map<string,CaptureCounts>();
   if(aiEnabled&&api.mode==='live'){
    // Reuse one verified owner session for the bounded list. A late response
    // cannot repopulate a refreshed drawer or cross an account change.
    publish({status:'loading',rows:items.length});
    const {db,verify}=await settingsOwnerClient(scope);
    await Promise.all(items.map(async item=>counts.set(item.id,await readCaptureCounts(db,item.id))));
    verify();
   }
   publish({status:'ready',items,total,counts});
  }
  void load().catch(()=>publish({status:'error'}));
  return ()=>{current=false;};
 },[generation,revision,aiEnabled,initialBody]);
 useEffect(()=>{
  // Files left by an earlier removal that failed or lost its reply are removed now; a failure waits for next time.
  if(initialBody===undefined)void getQuickCaptureApi().retryCleanup().catch(()=>undefined);
 },[initialBody]);
 const baseReason=useMemo(()=>quickCaptureProblem(body,files),[body,files]);
 // A refused file says so on its own chip and never holds back the text or the other files.
 const reason=intakeEnabled&&proposal.acceptedRefs.length&&!body.trim() ? '' : baseReason;
 useEffect(()=>{if(intakeEnabled)setId(quickCaptureId());},[intakeEnabled,selection.revision]);
 function add(event:ChangeEvent<HTMLInputElement>){
  const chosen=[...(event.target.files??[])];
  event.target.value='';
  if(!chosen.length)return;
  setError('');setId(quickCaptureId());
  if(intakeEnabled){draft.add(webInputs(chosen));return;}
  const made=chosen.map(file=>({id:quickCaptureId(),file,name:quickCaptureName(file.name,file.type),
   preview:file.type.startsWith('image/')&&typeof URL.createObjectURL==='function'?URL.createObjectURL(file):null}));
  setFiles(current=>{
   const next=[...current,...made];
   for(const extra of next.slice(QUICK_CAPTURE_FILE_LIMIT))if(extra.preview)URL.revokeObjectURL(extra.preview);
   return next.slice(0,QUICK_CAPTURE_FILE_LIMIT);
  });
  if(latest.current.length+chosen.length>QUICK_CAPTURE_FILE_LIMIT)setError('A quick capture keeps up to '+QUICK_CAPTURE_FILE_LIMIT+' photos or files.');
 }
 function remove(fileId:string){
  setId(quickCaptureId());
  setFiles(current=>current.filter(item=>{if(item.id===fileId&&item.preview)URL.revokeObjectURL(item.preview);return item.id!==fileId;}));
 }
 async function save(){
  if(busy||reason)return;
  setBusy(true);setError('');
  const snapshot={id,body,files},session=recentSessionForMountedView();
  try{
   const api=getQuickCaptureApi();
   if(intakeEnabled&&proposal.acceptedRefs.length){
    const selected=await captureFiles(draft,selection.revision,proposal.acceptedRefs);
    snapshot.files=selected.map(file=>({...file,preview:null}));
   }
   if(session!==recentSessionForMountedView())return;
   const made=await api.save(snapshot);
   if(session!==recentSessionForMountedView())return;
   // A caller-owned selection stays available in the parent for Undo.
   if(intakeEnabled&&!draftId)forgetIntake(draft);
   onSaved?.(made);
   const left=intakeEnabled?proposal.rejected.length:0;
   if(!onSaved)notify('Saved for sorting'+(left?' · '+left+(left===1?' file':' files')+' left out':''),{tone:'success',action:{label:'Undo',onClick:()=>api.discard(made.id).catch(problem=>
    notify(problem instanceof Error?problem.message:'Could not remove the quick capture.',{tone:'danger'}))}});
   // A saved draft is not unsaved work: clear it so closing does not ask to discard it.
   for(const item of snapshot.files)if(item.preview)URL.revokeObjectURL(item.preview);
   setBody('');setFiles([]);
   onClose();
  }catch(problem){setError(problem instanceof Error?problem.message:'Could not save. Try again.');}
  finally{setBusy(false);}
 }
 async function discard(capture:QuickCapture){
  try{await getQuickCaptureApi().discard(capture.id);}
  catch(problem){setError(problem instanceof Error?problem.message:'Could not remove the quick capture.');}
  finally{refresh();}
 }
 const dirty=!!body.trim()||files.length>0||(intakeEnabled&&selection.items.length>0);
 return <OverlayFrame title={initialBody===undefined?'Quick capture':'New note'} dirty={dirty}
  footer={<>{reason&&dirty&&<p id="v7-quick-capture-reason" className="v7-disabled-reason v7-footer-reason">{reason}</p>}
   <Button variant="primary" loading={busy} disabled={!!reason} aria-describedby={reason&&dirty?'v7-quick-capture-reason':undefined} onClick={()=>{void save();}}>Save</Button></>}>
  <div className="v7-capture-step v7-quick-capture">
   {captureNotice&&<p role="status">{captureNotice}</p>}
   {/* Read-only while saving: the saved text is the snapshot sent, so nothing typed meanwhile can be lost. */}
   <textarea ref={editor} data-v7-autofocus="true" className="v7-capture-field" rows={3} maxLength={4000} aria-label="Quick capture text"
    readOnly={busy} aria-busy={busy||undefined}
    placeholder="Type, or add a photo or file" value={body} onChange={event=>{if(busy)return;setBody(event.target.value);setId(quickCaptureId());}}/>
   <div className="v7-quick-capture-add" role="group" aria-label="Add">
    <Button small variant="ghost" disabled={busy} onClick={()=>camera.current?.click()}><Camera aria-hidden="true"/>Take photo</Button>
    <Button small variant="ghost" disabled={busy} onClick={()=>photos.current?.click()}><ImagePlus aria-hidden="true"/>Photos</Button>
    <Button small variant="ghost" disabled={busy} onClick={()=>others.current?.click()}><Paperclip aria-hidden="true"/>Files</Button>
    <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={add} aria-label="Take photo"/>
    <input ref={photos} type="file" accept="image/*" multiple hidden onChange={add} aria-label="Choose photos"/>
    <input ref={others} type="file" multiple hidden onChange={add} aria-label="Choose files"/>
   </div>
   {intakeEnabled&&<AttachmentRow quickCapture draft={draft} disabled={busy} onCapture={()=>editor.current?.focus()}/>}
   {files.length>0&&<ul className="v7-quick-capture-files" aria-label="Attached">{files.map(item=><li key={item.id}>
    {item.preview?<img src={item.preview} alt=""/>:<span className="v7-quick-capture-icon" aria-hidden="true"><FileText/></span>}
    <span className="v7-quick-capture-name"><span>{item.name}</span><small>{size(item.file.size)}</small></span>
    <button type="button" aria-label={'Remove '+item.name} disabled={busy} onClick={()=>remove(item.id)}><X aria-hidden="true"/></button>
   </li>)}</ul>}
   {error&&<p role="alert" className="v7-alert">{error}</p>}
   <p className="v7-capture-hint">Saved as it is. Ask Claude to sort your quick captures into tasks, cards, Money or notes.</p>
   {waiting.status==='loading'&&<section className="v7-quick-capture-waiting" role="status" aria-label="Loading waiting captures">
    <p className="v7-eyebrow" aria-hidden="true">Waiting to be sorted</p>
    <ul aria-hidden="true">{Array.from({length:waiting.rows},(_,index)=><li key={index}>
     <span className="v7-skeleton"><span/></span><i className="v7-icon-button"/>
    </li>)}</ul>
   </section>}
   {waiting.status==='error'&&<p role="alert" className="v7-alert">Could not load waiting captures. <button type="button" onClick={refresh}>Try again</button></p>}
   {waiting.status==='ready'&&<section className="v7-quick-capture-waiting" aria-label="Waiting to be sorted">
    <p className="v7-eyebrow">Waiting to be sorted · {waiting.total}</p>
    <ul>{waiting.items.map(capture=><li key={capture.id}>
     <span>{capture.body.trim()||attachmentSummary(capture.attachments)}{capture.body.trim()&&capture.attachments.length>0&&<small> · {attachmentSummary(capture.attachments)}</small>}{waiting.counts.has(capture.id)&&<CaptureOutcome counts={waiting.counts.get(capture.id)!}/>}</span>
     <button type="button" aria-label="Remove this quick capture" onClick={()=>{void discard(capture);}}><X aria-hidden="true"/></button>
    </li>)}</ul>
   </section>}
  </div>
 </OverlayFrame>;
}
