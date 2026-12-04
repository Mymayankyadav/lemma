import {useState} from 'react';
import {Sheet} from '../../../ui/v7/Sheet';
import {Button,Field} from '../../../ui/v7/Controls';
import {useProjectDeletePreview,usePurgeProject,useTrashProject} from '../../../data/hooks';
import type {ProjectDeletePreview,ProjectSummary} from '../../../data/types';
import {useToast} from '../../../ui/Toast';

/** N299 (Owner: "delete a path which will delete all the session, concepts, cards and everything related to it").
 *  `trash` moves the path to Deleted for 7 days; `purge` erases a path already in Deleted now. Either needs the
 *  path's exact name, and says what goes, including concepts the path shares with others. */
export function DeletePathSheet({project,mode,onClose}:{project:ProjectSummary;mode:'trash'|'purge';onClose:()=>void}){
 const preview=useProjectDeletePreview(project.id),trash=useTrashProject(),purge=usePurgeProject(),notify=useToast();
 const [typed,setTyped]=useState(''),[error,setError]=useState<string|null>(null);
 // The destructive button needs the exact name and a current, successfully loaded preview of what goes.
 const ready=preview.isSuccess&&!preview.isFetching;
 const matches=typed===project.title,busy=trash.isPending||purge.isPending,canConfirm=matches&&ready;
 async function confirm(){
  if(!canConfirm||busy)return;
  setError(null);
  try{
   if(mode==='trash'){
    await trash.mutateAsync({id:project.id,confirmTitle:typed});
    notify('Path moved to Deleted. It is erased permanently in 7 days.',{tone:'success'});
   }else{
    const {filesPending}=await purge.mutateAsync(project.id);
    notify(filesPending>0
     ?'Path deleted. '+filesPending+(filesPending===1?' file is':' files are')+' still being removed; Lemma retries when Paths opens.'
     :'Path deleted permanently',{tone:'success'});
   }
   onClose();
  }catch(failure){setError(failure instanceof Error?failure.message:'Could not delete this path');}
 }
 return <Sheet open onClose={onClose} title={mode==='trash'?'Delete “'+project.title+'”?':'Delete “'+project.title+'” now?'}
  footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>
   <Button variant="primary" destructive disabled={!canConfirm} loading={busy} onClick={()=>{void confirm();}}>
    {mode==='trash'?'Move to Deleted':'Delete permanently'}</Button></>}>
  <div className="v7-delete-path">
   <p>{mode==='trash'
    ?'The path moves to Deleted, where you can restore it for 7 days. After that, everything below is erased permanently.'
    :'Everything below is erased permanently. This can’t be undone.'}</p>
   {preview.isError?<div role="alert" className="v7-delete-path-error"><p>Couldn’t load what this path holds, so it can’t be deleted yet.</p>
     <Button small onClick={()=>{void preview.refetch();}}>Try again</Button></div>
    :preview.data?<DeletePreview preview={preview.data}/>
    :<p className="v7-meta" aria-busy="true">Counting what this path holds…</p>}
   <Field label="Type the path’s name to confirm" value={typed} autoComplete="off" spellCheck={false}
    onChange={event=>{setTyped(event.target.value);setError(null);}} hint={project.title} error={error??undefined}/>
  </div>
 </Sheet>;
}

const plural=(n:number,one:string,many=one+'s')=>n+' '+(n===1?one:many);
function DeletePreview({preview}:{preview:ProjectDeletePreview}){
 const parts=[plural(preview.checkpoints,'checkpoint'),plural(preview.sessions,'session'),plural(preview.cards,'card'),
  plural(preview.sources,'source'),plural(preview.concepts,'concept'),plural(preview.timeEntries,'timer entry','timer entries'),
  plural(preview.tasks,'task'),plural(preview.calendarBlocks,'calendar block')];
 return <>
  <ul className="v7-delete-path-counts" aria-label="What is deleted">{parts.map(part=><li key={part}>{part}</li>)}</ul>
  <p className="v7-meta">Reviews, tutor conversations, evidence, practice and plan history go with them.</p>
  {preview.sharedConcepts>0&&<p className="v7-delete-path-shared" role="note">
   {plural(preview.sharedConcepts,'concept')} {preview.sharedConcepts===1?'is':'are'} also used in {listPaths(preview.sharedPaths)}.
   {' '}{preview.sharedConcepts===1?'It is':'They are'} deleted too, with {preview.sharedConcepts===1?'its':'their'} links and evidence there;
   {' '}{preview.sharedPaths.length===1?'that path keeps':'those paths keep'} {preview.sharedPaths.length===1?'its':'their'} cards and checkpoints.</p>}
 </>;
}
const listPaths=(titles:string[])=>titles.length<=1?(titles[0]??'another path'):titles.slice(0,-1).join(', ')+' and '+titles.at(-1);
