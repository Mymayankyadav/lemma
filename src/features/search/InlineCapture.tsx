import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {X} from 'lucide-react';
import {Button,IconButton} from '../../ui/v7/Controls';
import {getMode} from '../../data/mode';
import {recentSession,recentSessionForMountedView} from '../../ui/v7/recentScope';
import {useOnline} from '../../ui/v7/savedCopy';
import {propose,unknownType,type Intake} from '../../data/attachments/intake';
import {QUICK_CAPTURE_TEXT_LIMIT} from '../../data/quick-captures/model';
import LazyOverlay from '../../app/v7/LazyOverlay';
import {ActionFrame} from './ActionCard';
import type {ActionRequest,Result} from './actionRegistry';
import {discardDraft,fileCount,finishDraft,freshDraft,restoreDraft,retainDraft,sameRefs,saveDraft,undoDraft,unsavedDrafts,type Draft,type Saved} from './captureDraft';

const TaskEditor=lazy(()=>import('../tasks/v7/TaskSheetV7'));
const noteSource={read:()=>import('../../app/v7/QuickCaptureSheet')};

export function InlineCapture({result,request,intake,session,visit,query,busyChanged,finish,reviewCapture}:{
  result:Extract<Result,{kind:'CaptureDraft'}>; request:ActionRequest; intake?:Intake; session:string;
  visit?:string; query:string; busyChanged:(busy:boolean)=>void; finish:()=>void; reviewCapture:()=>void;
}) {
  const refs=result.attachmentRefs??[];
  const [draft,setDraft]=useState(()=>restoreDraft(session,query,result.captureKind,result.editableText,refs,intake,visit));
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [editor,setEditor]=useState(false);
  const [receipt,setReceipt]=useState<Saved|undefined>(draft.saved);
  const [undoable,setUndoable]=useState(true);
  const lock=useRef(false),live=useRef(true);
  const client=useQueryClient();
  const {text,kind}=draft;
  const isTask=kind==='task',busy=!!status,expired=request.expiredCapture();
  const items=intake?.get().items??[];
  const excluded=propose(items,'capture').rejected[0]?.reason??items.map(unknownType).find(Boolean);
  const needsEditor=isTask&&(refs.length>0||text.length>200||/\n|\bdue\s+(?:on\s+)?\S|\bby\s+\d{4}-\d\d-\d\d/i.test(text));
  const valid=(!!text.trim()||(!isTask&&!!refs.length))&&text.length<=QUICK_CAPTURE_TEXT_LIMIT;
  const current=()=>live.current&&session===recentSessionForMountedView();
  // The restored owner can write before the sign-in is confirmed. Only saving waits for it.
  const online=useOnline(),unconfirmed=session!==recentSession();
  const next=(kind:Draft['kind'],text:string)=>freshDraft({session,query,intake,visit},kind,text,refs,draft);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;busyChanged(false);};},[busyChanged]);
  function replace(value:Draft){
    retainDraft(value);setDraft(value);setReceipt(undefined);setError('');setUndoable(true);
  }
  function edit(value:string,as=kind){
    if(lock.current)return;
    replace(next(as,value));
  }
  function invalidate(){
    for(const key of ['tasks','home','quick-captures','proposals','calendar'])void client.invalidateQueries({queryKey:[key]});
  }
  async function save(){
    if(lock.current||!valid||needsEditor||excluded||unconfirmed||!current())return;
    if(!request.current()){setError('Review the draft before saving.');return;}
    if(getMode()==='live'&&!navigator.onLine){setError('Not saved — try again');return;}
    lock.current=true;busyChanged(true);setError('');setStatus('Saving…');
    const attempt=sameRefs(draft,refs)?draft:next(kind,text);
    setDraft(attempt);
    try{
      const result=await saveDraft(attempt,intake,request.current,()=>{if(current())setStatus('Checking whether it saved…');});
      if(current()){setReceipt(result);invalidate();}
    }catch{if(current())setError('Not saved — try again');}
    finally{lock.current=false;if(current()){setStatus('');busyChanged(false);}}
  }
  async function undo(){
    if(!receipt||lock.current||!current())return;
    lock.current=true;busyChanged(true);setStatus('Undoing…');setError('');
    try{
      const removed=await undoDraft(draft,receipt);
      draft.undoUnsure=false;
      if(removed==='changed'){
        if(current()){setUndoable(false);setError('This '+receipt.kind+' changed. Open it to review.');}
        return;
      }
      // The text goes back even if Search closed before the reply.
      const again=next(kind,text);
      retainDraft(again);
      if(!current())return;
      invalidate();replace(again);
      if(removed==='cleanup')setError('Note removed. File cleanup is pending.');
    }catch{
      // The item may be gone. Keep the text and let the owner check again.
      draft.undoUnsure=true;retainDraft(draft);
      if(current())setError('Could not undo. Try again.');
    }
    finally{lock.current=false;if(current()){setStatus('');busyChanged(false);}}
  }
  function done(){
    if(!current())return;
    if(draft.undoUnsure){finish();return;}
    finishDraft(draft);finish();
  }
  function savedElsewhere(value:Saved){
    if(!current())return;
    const savedText=value.kind==='task'?value.item.title:value.item.body;
    const savedRefs=value.kind==='note'?value.item.attachments.map(file=>file.id):refs;
    const saved:Draft={...next(value.kind,savedText),refs:savedRefs,saved:value};
    retainDraft(saved);setDraft(saved);setReceipt(value);setEditor(false);invalidate();
  }
  if(receipt)return <ActionFrame kind="Quick capture" title={receipt.kind==='task'?'Saved in Tasks':'Saved in Quick capture'} subtitle="Just now">
    <p className="bar-verbatim">{receipt.kind==='task'?receipt.item.title:receipt.item.body}</p>
    <p role="status">{status||error}</p>
    <div className="bar-action-buttons">
      <Button disabled={busy||!undoable} onClick={()=>void undo()}>Undo</Button>
      <Button disabled={busy} onClick={done}>Done</Button>
    </div>
  </ActionFrame>;
  return <ActionFrame kind="Quick capture" title={isTask?'Task':'Note'} subtitle={isTask?'Tasks':'Quick capture'}>
    <div role="group" aria-label="Save as" className="bar-action-buttons">
      <Button disabled={busy} aria-pressed={!isTask} onClick={()=>edit(text,'note')}>Note</Button>
      <Button disabled={busy} aria-pressed={isTask} onClick={()=>edit(text,'task')}>Task</Button>
    </div>
    <label className="v7-field-group">{isTask?'Task title':'Note text'}
      <textarea className="v7-capture-field" rows={isTask?2:4} value={text} readOnly={busy}
        onChange={event=>edit(event.target.value)}/>
    </label>
    {isTask&&refs.length>0&&<p>Tasks cannot hold files. Your selection stays here.</p>}
    {excluded&&<p>{excluded}</p>}
    {text.length>QUICK_CAPTURE_TEXT_LIMIT&&<p>Shorten the text before saving.</p>}
    {expired&&!busy?<p role="status">Review the draft before saving.</p>:
      (error||status)?<p role="status">{status||error}</p>:
      unconfirmed&&<p role="status">{online?'Finishing sign-in…':'Connect to finish signing in.'}</p>}
    <div className="bar-action-buttons">
      {expired?<Button disabled={busy} onClick={()=>{
        if(current()&&request.expiredCapture()){setError('');reviewCapture();}
      }}>Review draft</Button>:needsEditor||excluded?<Button disabled={busy} onClick={()=>{
        if(!current())return;
        if(request.current())setEditor(true);else setError('Review the draft before saving.');
      }}>Open in editor</Button>:
        <Button variant="primary" disabled={!valid||busy||unconfirmed} onClick={()=>void save()}>{isTask?'Save task':'Save note'}</Button>}
    </div>
    {editor&&(isTask?<Suspense fallback={<p role="status">Opening task…</p>}>
      <TaskEditor initialTitle={text.trim().replace(/\s*\n\s*/g,' ')} onDismiss={()=>setEditor(false)} onSaved={item=>savedElsewhere({kind:'task',item})}/>
    </Suspense>:<LazyOverlay title="Quick capture" source={noteSource} onClose={()=>setEditor(false)}
      bodyProps={{initialBody:text,draftId:intake?.draftId,onClose:()=>setEditor(false),onSaved:item=>savedElsewhere({kind:'note',item})}}/>)}
  </ActionFrame>;
}

const summary=(draft:Draft)=>draft.text.trim().split('\n')[0].slice(0,80)||fileCount(draft)+(fileCount(draft)===1?' file':' files');
/** Text and files that were not saved are offered again after Search closes, until the owner saves or discards them. */
export function UnsavedDrafts({session,resume}:{session:string;resume:(draft:Draft)=>void}) {
  const [,refresh]=useState(0);
  const drafts=unsavedDrafts(session);
  if(!drafts.length)return null;
  return <section aria-label="Unsaved" className="bar-idle">
    <h3 className="lemma-bar-group-name">Unsaved</h3>
    {drafts.map(draft=>{
      const label=(draft.from==='files'?'':draft.kind==='task'?'Task · ':'Note · ')+summary(draft);
      return <div key={draft.id} className="bar-action-buttons bar-unsaved">
        <Button onClick={()=>resume(draft)}>{label}</Button>
        <IconButton label={'Discard '+label} onClick={()=>{discardDraft(draft);refresh(value=>value+1);}}><X/></IconButton>
      </div>;
    })}
  </section>;
}
