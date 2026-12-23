import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useNavigate,useSearchParams} from 'react-router';
import {openBar} from '../../../app/line/barText';
import {done} from '../../../app/line/doneCard';
import {LinePage} from '../../../app/line/Page';
import {authOwner} from '../../../data/authBoundary';
import {useSettings} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {getThoughtApi} from '../../../data/parked-thoughts';
import {getQuickCaptureApi} from '../../../data/quick-captures';
import {Button,NotOpened,PageHead,Row,Rows,Sheet} from '../../../ui/line';
import {recentSession,subscribeRecentSession} from '../../../ui/v7/recentScope';
import {CardEditorSheet} from '../../cards/v7/CardEditorSheet';
import type {EditorValue} from '../../cards/Editor';
import {copyNote} from './copyNote';
import {mergeKeptNotes,type KeptNote} from './keptNotes';
import {cardFromNote,taskFromNote} from './noteActions';
import {leaveNotes,notesLeft} from './noteChoices';
import {createNotePages} from './notePages';
import {NOTES_CHANGED,clearPendingNotesReading,notesChanged,openNotesReading} from './noteReadings';
import {NoteRead} from './NoteRead';
import {NotesList} from './Notes';
import {suggestedNotes} from './words';

type Edit={kind:'menu'|'task'|'card';note:KeptNote;operationId:string};
const message=(error:unknown)=>error instanceof Error?error.message:'The note could not be changed. Try again.';

function NotesForSession({session,query}:{session:string;query:string}){
  const navigate=useNavigate(),settings=useSettings();
  const zone=settings.data?.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [rows,setRows]=useState<KeptNote[]>([]),[hasMore,setHasMore]=useState(false);
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false),[revision,refresh]=useState(0);
  const [left,setLeft]=useState(()=>{try{return notesLeft(session);}catch{return new Set<string>();}});
  const [reading,setReading]=useState<KeptNote>(),[edit,setEdit]=useState<Edit>();
  const [title,setTitle]=useState(''),[problem,setProblem]=useState(''),[busy,setBusy]=useState(false);
  const inFlight=useRef(false),mounted=useRef(false),load=useRef<(()=>Promise<void>)|undefined>(undefined);
  const current=()=>session===recentSession();
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;clearPendingNotesReading(session);};},[session]);
  useEffect(()=>{
    const changed=()=>{if(current())refresh(value=>value+1);};
    window.addEventListener(NOTES_CHANGED,changed);
    return()=>window.removeEventListener(NOTES_CHANGED,changed);
  },[session]);
  useEffect(()=>{
    let active=true,running=false;
    const pages=createNotePages(getThoughtApi(),getQuickCaptureApi(),()=>active&&current(),()=>new Date(),zone,query);
    const next=async()=>{
      if(running||!active||!current())return;
      running=true;setLoading(true);setFailed(false);
      try{
        const page=await pages.next();
        if(active&&current()){setRows(old=>mergeKeptNotes(old,page.items));setHasMore(page.hasMore);}
      }catch{if(active&&current())setFailed(true);}
      finally{running=false;if(active&&current())setLoading(false);}
    };
    setRows([]);setHasMore(false);load.current=next;void next();
    return()=>{active=false;if(load.current===next)load.current=undefined;};
  },[session,zone,query,revision]);
  useEffect(()=>{
    const captures=getQuickCaptureApi();
    void captures.purgeDismissed?.().catch(error=>{
      if(mounted.current&&current())done({title:message(error),fault:true});
    });
  },[session]);
  const visible=rows,suggestions=suggestedNotes(visible,left);
  function choose(note:KeptNote,kind:Edit['kind']='menu'){
    if(!current())return;
    setReading(undefined);setProblem('');setTitle(note.text.trim().split('\n')[0]);
    setEdit({note,kind,operationId:crypto.randomUUID()});
  }
  function close(){if(!inFlight.current){setEdit(undefined);setProblem('');}}
  function receipt(text:string,undo?:()=>Promise<void>){
    if(!current())return;
    done({title:text,onUndo:undo?()=>{
      if(!current())return;
      void undo().then(()=>{if(current()){notesChanged();done({title:'Undone'});}},error=>{
        if(current())done({title:message(error),fault:true});
      });
    }:undefined});
  }
  async function write<T>(action:()=>Promise<T>,success:(result:T)=>void){
    if(inFlight.current||!current())return;
    inFlight.current=true;setBusy(true);setProblem('');
    try{const result=await action();if(current())success(result);}
    catch(error){if(mounted.current&&current())setProblem(message(error));}
    finally{inFlight.current=false;if(mounted.current&&current())setBusy(false);}
  }
  function keepTask(){
    if(!edit)return;
    const {note,operationId}=edit;
    void write(()=>taskFromNote(note,title,operationId),result=>{
      setEdit(undefined);notesChanged();receipt('Task kept',result.undo);
    });
  }
  function keepCard(value:EditorValue){
    if(!edit)return;
    const {note,operationId}=edit;
    void write(()=>cardFromNote(note,{...value,operationId:value.operationId??operationId}),result=>{
      setEdit(undefined);receipt('Card kept',result.undo);
    });
  }
  function drop(){
    if(!edit)return;
    const {note,operationId}=edit;
    void write(async()=>{
      if(note.kind==='thought'){
        const api=getThoughtApi(),{record}=await api.dismissThought(note.sourceId,note.version);
        return async()=>{await api.reopenThought(record.id,record.version);};
      }
      const api=getQuickCaptureApi();
      if(!api.setDismissed)throw Error('Drop is not available. Reopen your notes.');
      const result=await api.setDismissed(note.sourceId,note.version,true,operationId);
      return async()=>{await api.setDismissed!(result.id,result.version,false,crypto.randomUUID());};
    },undo=>{
      setRows(old=>old.filter(row=>row.id!==note.id));setEdit(undefined);notesChanged();
      receipt('Dropped',undo);
    });
  }
  function leave(){
    try{setLeft(leaveNotes(suggestions.map(note=>note.id),session));}
    catch(error){done({title:message(error),fault:true});}
  }
  function makeTasks(){
    if(!current())return;
    const lines=suggestions.map(note=>'todo: '+note.text.replace(/\s*\n\s*/g,' ')).join('\n');
    if(openNotesReading(lines))leave();
    else done({title:'The bar is still opening. Try again.',fault:true});
  }
  return <>
    <NotesList rows={visible} suggestions={suggestions} back={()=>navigate('/more')}
      search={()=>{if(current())openBar('find in notes: ');}} open={note=>{if(current())setReading(note);}} menu={note=>choose(note)}
      makeTasks={makeTasks} leave={leave} loading={loading} error={failed}
      retry={()=>void load.current?.()} more={hasMore?()=>void load.current?.():undefined}/>
    {reading&&<NoteRead key={reading.id} note={reading} session={session} close={()=>setReading(undefined)} menu={()=>choose(reading)}/>}
    {edit?.kind==='menu'&&<Sheet open title={edit.note.title} onClose={close}>
      <Rows label="Note actions">
        <Row title="Something to do from it" onClick={()=>choose(edit.note,'task')} disabled={busy}/>
        <Row title="A card from it" onClick={()=>choose(edit.note,'card')} disabled={busy}/>
        <Row title="Copy" onClick={()=>void write(()=>copyNote(edit.note,session),()=>{setEdit(undefined);receipt('Copied');})} disabled={busy}/>
        <Row title="Drop" onClick={drop} disabled={busy}/>
      </Rows>
      {problem&&<p role="alert">{problem}</p>}
    </Sheet>}
    {edit?.kind==='task'&&<Sheet open title="Something to do from it" onClose={close}
      footer={<Button onClick={keepTask} disabled={busy||!title.trim()}>Keep this task</Button>}>
      <div className="ln-note-task"><p>{edit.note.text}</p><label>Task
        <textarea value={title} onChange={event=>setTitle(event.target.value)} disabled={busy}/></label>
        <p>Nothing is kept until you say yes.</p>{problem&&<p role="alert">{problem}</p>}
      </div>
    </Sheet>}
    {edit?.kind==='card'&&<CardEditorSheet key={edit.operationId} open onClose={close} frame={Sheet}
      draft={{front:edit.note.text,back:''}} busy={busy} onSubmit={keepCard} submitError={problem}/>}
  </>;
}

export default function NotesPage(){
  const session=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
  const [search]=useSearchParams();
  if(getMode()!=='demo'&&!authOwner())return <LinePage label="Kept notes" placeholder="Keep a thought">
    <PageHead title="Kept notes" back="/more"/>
    <NotOpened title="Sign in to open your notes" text="Your notes stay with your account." onRetry={()=>window.location.reload()}/>
  </LinePage>;
  return <NotesForSession key={session} session={session} query={search.get('q')??''}/>;
}
