import {Suspense,useEffect,useRef,useState,type ComponentType,type MouseEvent} from 'react';
import {useLocation,useSearchParams} from 'react-router';
import type {CalendarBlockRecord} from '../../../data/study/contract';
import {retryLazy} from '../../../app/lazyModule';
import type {BlockSheetProps} from './BlockSheet';
import {lineOn} from '../../../ui/line/flag';
import {authGeneration} from '../../../data/authBoundary';
import {getStudyApi} from '../../../data/study';
import {calendarRange,dayKey,validDayKey} from '../model';
import {instantInZone,zonedInput} from './blockTime';
import {type CalendarBlockDraft,readCalendarBlockDraft} from './blockDraft';

export function moveRequest(params:URLSearchParams) {
 const from=params.get('from'),to=params.get('to'),title=params.get('title')?.trim();
 if(params.get('move')!=='1'||!validDayKey(from)||!validDayKey(to)||!title||title.length>200) return null;
 return {from,to,title};
}
export function prepareMove(request:NonNullable<ReturnType<typeof moveRequest>>,blocks:CalendarBlockRecord[],zone:string) {
 const {from,to,title}=request;
 const block=blocks.find(b=>b.status!=='cancelled'&&dayKey(new Date(b.startsAt),zone)===from&&
   b.title.toLocaleLowerCase().includes(title.toLocaleLowerCase()))??null;
 if(!block)return {block,date:to,title,draft:undefined};
 const old=zonedInput(block.startsAt,zone);
 const startsAt=instantInZone(to+old.slice(10),zone);
 if(!startsAt)throw Error('The selected time is not available on that day.');
 const endsAt=new Date(Date.parse(startsAt)+Date.parse(block.endsAt)-Date.parse(block.startsAt)).toISOString();
 const draft:CalendarBlockDraft={title:block.title,kind:block.kind,startsAt,endsAt,zone,status:block.status,
   projectId:block.projectId??null,subjectId:block.subjectId,checkpointId:block.checkpointId,taskId:block.taskId??null};
 return {block,date:to,title:block.title,draft};
}

const action = 'min-h-11 rounded-ctl border border-edge px-3 text-label font-semibold text-ink hover:bg-fill-1 focus-visible:outline-2 focus-visible:outline-amber';
const DeferredBlockSheet=retryLazy(()=>import('./BlockSheet'));

/** Isolated N27 controls; N26 owns the surrounding Agenda/Day/Week/Month switcher and ranges. */
export default function BlockSheetActions({blocks,date,zone,ready,onRefresh,showLaunchers=true,onClosed,v7=false,deleteWithUndo=false,startingMinutes,editor:BlockSheet=DeferredBlockSheet}:{
 blocks:CalendarBlockRecord[];date:string;zone:string;ready:boolean;onRefresh:()=>void;
 showLaunchers?:boolean;
 startingMinutes?:number;
 editor?:ComponentType<BlockSheetProps>;
 /** The v7 calendar draws the sheet with the kit. */
 v7?:boolean;
 deleteWithUndo?:boolean;
 /** N121: the Calendar page restores focus to whatever opened the dialog (grid, events list, menu). */
 onClosed?:()=>void;
}) {
 const [selected,setSelected]=useState<CalendarBlockRecord|null|undefined>(undefined);
 const [params,setParams]=useSearchParams(),location=useLocation();
 const move=lineOn()?moveRequest(params):null;
 const [moved,setMoved]=useState<ReturnType<typeof prepareMove>>();
 const [moveError,setMoveError]=useState(false);
 useEffect(()=>{
  setMoveError(false);
  setMoved(undefined);
  if(!move||!ready)return;
  let current=true;
  const generation=authGeneration();
  const load=move.from===date?Promise.resolve(blocks):getStudyApi().listCalendarBlocks(calendarRange(move.from,zone));
  void load.then(rows=>{
    if(current&&generation===authGeneration())setMoved(prepareMove(move,rows,zone));
  }).catch(()=>{if(current)setMoveError(true);});
  return ()=>{current=false;};
 },[move?.from,move?.to,move?.title,zone,ready,date,blocks]);
 const draft=moved?moved.draft:params.get('new')==='block'||params.has('edit')?readCalendarBlockDraft(location.state):undefined;
 // N121: open once per URL request. A refresh after saving must not reopen a dialog
 // while the router is still removing ?new=block or ?edit= from the URL.
 const handled=useRef<string|null>(null);
 useEffect(()=>{
  const key=(params.get('new')??'')+'|'+(params.get('edit')??'')+'|'+(params.get('start')??'');
  if(params.get('new')!=='block'&&!params.get('edit')){
   // Query navigation reuses Calendar. Release the previous URL-opened sheet.
   if(handled.current!==null)setSelected(undefined);
   handled.current=null;return;
  }
  if(!ready||handled.current===key)return;
  if(params.get('new')==='block'){handled.current=key;setSelected(null);return;}
  const id=params.get('edit');
  if(id){const found=blocks.find(block=>block.id===id);
   if(found&&found.status!=='cancelled'){handled.current=key;setSelected(found);}}
 },[ready,params,blocks]);
 const trigger=useRef<HTMLButtonElement|null>(null);
 const createOpener=useRef<HTMLButtonElement|null>(null);
 const open=(event:MouseEvent<HTMLButtonElement>,block:CalendarBlockRecord|null)=>{
  trigger.current=event.currentTarget;
  setSelected(block);
 };
 const close=()=>{
  if(move||params.has('new')||params.has('edit')||params.has('start')){
   const next=new URLSearchParams(params);
   if(move){next.delete('move');next.delete('from');next.delete('to');setMoved(undefined);}
   next.delete('new');next.delete('edit');next.delete('start');next.delete('task');next.delete('len');next.delete('title');setParams(next,{replace:true});
  }
  setSelected(undefined);
  // A deleted block removes its Edit opener; fall back to the persistent Add opener.
  queueMicrotask(()=>{
   if(onClosed){onClosed();return;}
   (trigger.current?.isConnected ? trigger.current : createOpener.current)?.focus();
  });
 };
 return <>
  {moveError&&<p role="alert">Could not prepare the calendar change. Nothing was saved.</p>}
  {(selected!==undefined||moved)&&<Suspense fallback={null}><BlockSheet v7={v7} deleteWithUndo={deleteWithUndo} draft={draft} initialTitle={moved?.title??params.get('title')??undefined} initialTaskId={params.get('task')??undefined} initialMinutes={startingMinutes??(Number(params.get('len'))||undefined)} key={(moved?.block?.id??selected?.id??'new')+':'+(draft?location.key:params.get('start')??'')} block={moved?moved.block:selected??null}
   initialStart={params.get('start')??undefined} date={moved?.date??date} zone={zone} onRefresh={onRefresh} onClose={close}/></Suspense>}
 </>;
}
