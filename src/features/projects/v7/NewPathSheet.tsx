import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useNavigate} from 'react-router';
import {Check,FileText,Plus,Trash2} from 'lucide-react';
import {Button,Field,IconButton} from '../../../ui/v7/Controls';
import {OverlayFrame} from '../../../app/v7/LazyOverlay';
import {useToast} from '../../../ui/Toast';
import {bytes,useNewPath} from '../../new-project/useNewPath';
import {authGeneration,onAccountChange} from '../../../data/authBoundary';
import {FromFiles} from '../../new-project/FromFiles';
import {pickedStudySources,studyIntakeOn} from '../../attachments/studyDestination';
import type {PathTransfer} from '../../new-project/pathTransfer';
import {clearReview,fileReview} from '../../../data/attachments/fileReview';
import {takeSharedSources} from '../../../platform/share';

const statusWord:Record<string,string>={queued:'Waiting',reading:'Reading',uploading:'Uploading',saving:'Saving',ready:'Added',failed:'Failed'};

/** PLAN §6.8 New path: a name, a dashed Sources drop zone, one note and a primary "Create path". The new path then opens
 *  with a "Tell your tutor" card (?new=1). */
export default function NewPathSheet(){
 // N265: a sheet opened for typing focuses its field rather than its title.
 const navigate=useNavigate(),notify=useToast(),input=useRef<HTMLInputElement>(null),uploading=useRef(false);
 const {name,setName,items,error,saving,created,remaining,enqueue,remove,submit}=useNewPath();
 const [transfer,setTransfer]=useState<PathTransfer|null>(null);
 const generation=useSyncExternalStore(onAccountChange,authGeneration);
 const intake=studyIntakeOn();
 function select(files:File[]){
  if(!files.length)return;
  if(!intake){enqueue(files);return;}
  setTransfer(pickedStudySources(files,{
   back:()=>setTransfer(null),
   open:project=>navigate('/p/'+encodeURIComponent(project.slug)+'?new=1')
  },name));
 }
 useEffect(()=>{if(transfer&&!transfer.selection.current())setTransfer(null);},[generation,transfer]);
 // N123: files shared to the Android app arrive here as sources; the first one's name suggests the path's name.
 useEffect(()=>{
  const selected=intake&&fileReview('newPath');
  if(selected&&!transfer){
   clearReview(selected);
   // The sheet holds the files now. Clearing the Search selection, as the Money lock does, must not stop it.
   setTransfer(pickedStudySources(selected.files,{
    back:()=>navigate(-1),
    open:project=>navigate('/p/'+encodeURIComponent(project.slug)+'?new=1')
   },name));
   return;
  }
  const consume=()=>{if(uploading.current||transfer)return;const shared=takeSharedSources();if(!shared.length)return;select(shared);if(!intake)setName(previous=>previous||shared[0].name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').slice(0,100));};
  window.addEventListener('lemma:shared-sources',consume);consume();
  return()=>window.removeEventListener('lemma:shared-sources',consume);
 },[transfer]);
 if(intake&&transfer?.selection.current())return <FromFiles transfer={transfer}/>;
 async function create(){
  uploading.current=true;
  const result=await submit().finally(()=>{uploading.current=false;});
  const extra=takeSharedSources();if(extra.length)enqueue(extra);
  if(result.kind==='created'&&!extra.length)navigate('/p/'+encodeURIComponent(result.project.slug)+'?new=1');
  else if(result.kind==='partial')notify('Path saved. Retry or remove the files that failed.',{tone:'danger'});
  else if(result.kind==='failed')notify('Could not save your path',{tone:'danger'});
 }
 const label=saving?'Saving path and sources':created&&remaining?'Retry remaining uploads':'Create path';
 return <OverlayFrame title="New path" footer={<>{!name.trim()&&!saving&&<p className="v7-disabled-reason v7-footer-reason" id="v7-new-path-reason">Name your path to create it</p>}<Button variant="primary" form="v7-new-path" type="submit" loading={saving} disabled={!name.trim()} aria-describedby={!name.trim()?'v7-new-path-reason':undefined}>{label}</Button></>}>
  <form id="v7-new-path" className="v7-newpath" onSubmit={event=>{event.preventDefault();void create();}}>
   <Field label="Name" placeholder="e.g. Abstract Algebra" required maxLength={100} autoFocus autoComplete="off"
    value={name} onChange={event=>setName(event.target.value)} disabled={saving||!!created}/>
   <section aria-label="Sources" className="v7-newpath" onDragOver={event=>event.preventDefault()}
    onDrop={event=>{event.preventDefault();if(!saving)select(Array.from(event.dataTransfer.files));}}>
    <input ref={input} hidden type="file" multiple accept=".pdf,application/pdf,.tex,.latex,.ltx,application/x-tex,text/x-tex,.md,.markdown,text/markdown"
     onChange={event=>{if(event.currentTarget.files)select(Array.from(event.currentTarget.files));event.currentTarget.value='';}}/>
    <button type="button" className="v7-newpath-drop" disabled={saving} onClick={()=>input.current?.click()}>
     <Plus aria-hidden="true"/><span>Add a PDF, .tex or .md · 50 MB each</span></button>
    {items.length>0&&<ul className="v7-newpath-files" aria-label="Sources to add">{items.map(item=><li key={item.id}>
     <FileText aria-hidden="true"/>
     <span><strong>{item.name}</strong><small>{bytes(item.size)} · {statusWord[item.status]}{item.progress?.pageCount?' · '+item.progress.page+' of '+item.progress.pageCount+' pages':''}</small>
      {item.error&&<small role="alert" className="v7-error">{item.error}</small>}</span>
     {item.status==='ready'?<Check aria-label="Added"/>:!saving&&<IconButton label={'Remove '+item.name} onClick={()=>remove(item.id)}><Trash2 aria-hidden="true"/></IconButton>}
    </li>)}</ul>}
   </section>
   {error&&<p role="alert" className="v7-error">{error}</p>}
   <p className="v7-newpath-note">Your tutor fills in the subject, goal and plan.</p>
  </form>
 </OverlayFrame>;
}
