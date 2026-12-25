import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useNavigate} from 'react-router';
import {Check,FileText,Trash2} from 'lucide-react';
import {Button,Field,IconButton} from '../../../ui/v7/Controls';
import {OverlayFrame} from '../../../app/v7/LazyOverlay';
import {useToast} from '../../../ui/Toast';
import {useOnline} from '../../../ui/v7/savedCopy';
import {getApi} from '../../../data';
import {bytes,useNewPath} from '../../new-project/useNewPath';
import {authGeneration,onAccountChange} from '../../../data/authBoundary';
import {AddSources,FromFiles} from '../../new-project/FromFiles';
import {pickedStudySources,studyIntakeOn,studySources} from '../../attachments/studyDestination';
import type {PathTransfer} from '../../new-project/pathTransfer';
import {clearReview,fileReview,type FileReview} from '../../../data/attachments/fileReview';
import {webInputs,type Intake} from '../../../data/attachments/intake';
import {takeSharedSources} from '../../../platform/share';

const statusWord:Record<string,string>={queued:'Waiting',reading:'Reading',uploading:'Uploading',saving:'Saving',ready:'Added',failed:'Failed'};

const idle=()=>()=>{},none=()=>null;
/** The name typed for a Search selection, for when Back leads there and the files come here again. */
const typedNames=new WeakMap<Intake,string>();
/** Search keeps the same selection as this sheet. Back finds the files added here, without those the path already has. */
function searchSelection({draft,files,refs}:FileReview){
 const held=new Map(files.map((file,index)=>[file,refs[index]]));
 return {
  add(more:File[]){
   draft.limit=Math.max(draft.limit,draft.get().items.length+more.length);
   draft.add(webInputs(more));
   draft.get().items.slice(-more.length).forEach((item,index)=>held.set(more[index],item.ref));
  },
  release(file:File){const ref=held.get(file);if(ref)draft.remove(ref);},
 };
}

/** PLAN §6.8 New path: a name, a dashed Sources drop zone, one note and a primary "Create path". The new path then opens
 *  with a "Tell your tutor" card (?new=1). */
export default function NewPathSheet(){
 // N265: a sheet opened for typing focuses its field rather than its title.
 const navigate=useNavigate(),notify=useToast(),uploading=useRef(false),online=useOnline();
 const {name,setName,items,error,saving,created,remaining,enqueue,remove,submit,createDraft,addFile}=useNewPath();
 const [transfer,setTransfer]=useState<PathTransfer|null>(null),[reviewing,setReviewing]=useState(true);
 const search=useRef<ReturnType<typeof searchSelection>|undefined>(undefined);
 const state=useSyncExternalStore(transfer?.subscribe??idle,transfer?.snapshot??none);
 const draft=transfer?.selection.current()?state:null;
 const generation=useSyncExternalStore(onAccountChange,authGeneration);
 const intake=studyIntakeOn();
 const port={list:()=>getApi().listProjects(),read:(slug:string)=>getApi().getProject(slug),create:createDraft,add:addFile};
 const open=(project:{slug:string})=>navigate('/p/'+encodeURIComponent(project.slug)+'?new=1');
 function select(files:File[]){
  if(!files.length)return;
  if(!intake){enqueue(files);return;}
  if(transfer&&!transfer.editable())return;
  setReviewing(true);
  if(transfer){search.current?.add(files);transfer.append(studySources(files,search.current?.release));return;}
  const next=pickedStudySources(files,{open,back:()=>next.snapshot().path?navigate('/projects'):edit(next)},name);
  setTransfer(next);
 }
 /** Back to the form with the same draft. Without a usable file it is the ordinary form again. */
 function edit(next:PathTransfer){
  setReviewing(false);
  const {name,rows}=next.snapshot();
  if(!rows.some(row=>row.state!=='excluded')){setName(name);setTransfer(null);}
 }
 useEffect(()=>{if(transfer&&!transfer.selection.current()){search.current=undefined;setTransfer(null);}},[generation,transfer]);
 // N123: files shared to the Android app arrive here as sources; the first one's name suggests the path's name.
 useEffect(()=>{
  const selected=intake&&fileReview('newPath');
  if(selected&&!transfer){
   clearReview(selected);
   // The sheet holds the files now. Clearing the Search selection, as the Money lock does, must not stop it.
   const from=searchSelection(selected);
   const next=pickedStudySources(selected.files,{open,back:()=>navigate(-1)},typedNames.get(selected.draft)||name,from.release);
   const suggested=next.snapshot().name;
   next.subscribe(()=>{
    const {name,path}=next.snapshot();
    if(path)typedNames.delete(selected.draft);
    else if(name!==suggested)typedNames.set(selected.draft,name);
   });
   search.current=from;
   setTransfer(next);
   return;
  }
  const consume=()=>{if(uploading.current||(transfer&&!transfer.editable()))return;const shared=takeSharedSources();if(!shared.length)return;select(shared);if(!intake)setName(previous=>previous||shared[0].name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ').slice(0,100));};
  window.addEventListener('lemma:shared-sources',consume);consume();
  return()=>window.removeEventListener('lemma:shared-sources',consume);
 },[transfer,name]);
 if(intake&&reviewing&&transfer&&draft)return <FromFiles transfer={transfer} port={port} onAdd={select}/>;
 async function create(){
  if(transfer){setReviewing(true);if(online)void transfer.submit(port);return;}
  uploading.current=true;
  const result=await submit().finally(()=>{uploading.current=false;});
  const extra=takeSharedSources();if(extra.length)enqueue(extra);
  if(result.kind==='created'&&!extra.length)navigate('/p/'+encodeURIComponent(result.project.slug)+'?new=1');
  else if(result.kind==='partial')notify('Path saved. Retry or remove the files that failed.',{tone:'danger'});
  else if(result.kind==='failed')notify('Could not save your path',{tone:'danger'});
 }
 const title=draft?draft.name:name;
 const sources=draft?draft.rows.filter(row=>row.state!=='excluded').map(({id,name,size})=>({id,name,size,status:'queued',progress:null,error:null})):items;
 const label=saving?'Saving path and sources':created&&remaining?'Retry remaining uploads':draft?.checking?'Check path':'Create path';
 return <OverlayFrame title="New path" footer={<>{!title.trim()&&!saving&&<p className="v7-disabled-reason v7-footer-reason" id="v7-new-path-reason">Name your path to create it</p>}<Button variant="primary" form="v7-new-path" type="submit" loading={saving} disabled={!title.trim()} aria-describedby={!title.trim()?'v7-new-path-reason':undefined}>{label}</Button></>}>
  <form id="v7-new-path" className="v7-newpath" onSubmit={event=>{event.preventDefault();void create();}}>
   <Field label="Name" placeholder="e.g. Abstract Algebra" required maxLength={100} autoFocus autoComplete="off"
    value={title} onChange={event=>transfer?transfer.rename(event.target.value):setName(event.target.value)} disabled={saving||!!created||draft?.checking}/>
   <section aria-label="Sources" className="v7-newpath" onDragOver={event=>event.preventDefault()}
    onDrop={event=>{event.preventDefault();if(!saving)select(Array.from(event.dataTransfer.files));}}>
    <AddSources disabled={saving||draft?.checking} onFiles={select}/>
    {sources.length>0&&<ul className="v7-newpath-files" aria-label="Sources to add">{sources.map(item=><li key={item.id}>
     <FileText aria-hidden="true"/>
     <span><strong>{item.name}</strong><small>{bytes(item.size)} · {statusWord[item.status]}{item.progress?.pageCount?' · '+item.progress.page+' of '+item.progress.pageCount+' pages':''}</small>
      {item.error&&<small role="alert" className="v7-error">{item.error}</small>}</span>
     {item.status==='ready'?<Check aria-label="Added"/>:!saving&&!draft?.checking&&<IconButton label={'Remove '+item.name} onClick={()=>{if(!transfer)return remove(item.id);transfer.remove(item.id);edit(transfer);}}><Trash2 aria-hidden="true"/></IconButton>}
    </li>)}</ul>}
   </section>
   {error&&<p role="alert" className="v7-error">{error}</p>}
   <p className="v7-newpath-note">Your tutor fills in the subject, goal and plan.</p>
  </form>
 </OverlayFrame>;
}
