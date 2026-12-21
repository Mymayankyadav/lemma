import {dayBounds,loggedMinutes} from '../../../lib/effort';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {useSearchParams} from 'react-router';
import {useEffect,useMemo,useState,useSyncExternalStore} from 'react';
import {ChevronLeft,ChevronRight,Download,Pencil,Scissors,Ban,RotateCcw} from 'lucide-react';
import {getStudyApi} from '../../../data/study';
import {authGeneration} from '../../../data/authBoundary';
import type {StudyEntryRecord,StudyRange} from '../../../data/study/contract';
import {useProjects,useSettings} from '../../../data/hooks';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {isFlagOn} from '../../../flags';
import {Button,DatePicker,Field,IconButton,Sheet,Skeleton} from '../../../ui/v7/components';
import {TimeRange} from '../../../ui/v7/KitPrimitives';
import {RowMenu} from '../../../ui/v7/RowMenu';
import {EntrySheetV7} from './EntrySheetV7';
import {StatusBadge} from '../../../ui/v7/Status';
import {subjectClass} from '../../../ui/v7/Subject';
import {formatClock,formatDuration,formatLongDate,formatShortDate,ownerZone} from '../../../lib/format';
import {useToast} from '../../../ui/Toast';
import {useUndo} from '../../../ui/v8';
import {kitSubject} from '../../atlas/v7/model';
import {weekStartDay} from '../../calendar/model';
import {civilDay,addDays} from '../../progress-v6/model';
import {ProgressTabs} from '../../insights/v7/ProgressV7';
import {createIntentRead} from '../../../app/v7/intentRead';
import {csvLog,visibleLogRange,visibleLogRecords} from '../Page';
import {weekRangeLabel} from './weekLabel';
import {manualFocusInterval} from '../local-time';
import '../../insights/v7/progress.css';
import './log.css';

const entries=createIntentRead((range:StudyRange)=>getStudyApi().listStudyEntries(range),range=>range.start+':'+range.end);
let entryRevision=0;
const entryListeners=new Set<()=>void>();
const currentEntryRevision=()=>entryRevision;
function subscribeToEntries(listener:()=>void){
 entryListeners.add(listener);
 return ()=>{entryListeners.delete(listener);};
}
function refreshAfterWrite(){
 // A write can change two weeks and can complete after the Log has remounted.
 entries.invalidate();
 entryRevision++;
 for(const listener of entryListeners)listener();
}
export function warmTimeLog(zone:string){
 entries.warm(visibleLogRange(weekStartDay(civilDay(new Date(),zone)),zone));
}

function entriesForDay(entries:StudyEntryRecord[],day:string,zone:string){
 const range=dayBounds(day,zone),from=Date.parse(range.start),to=Date.parse(range.end);
 const rows=entries.flatMap(entry=>{
  const intervals=entry.intervals.flatMap(interval=>{
   if(!interval.end)return [];
   const start=Math.max(from,Date.parse(interval.start)),end=Math.min(to,Date.parse(interval.end));
   return end>start?[{kind:interval.kind,start:new Date(start).toISOString(),end:new Date(end).toISOString()}]:[];
  }).sort((a,b)=>a.start.localeCompare(b.start));
  if(!intervals.length)return [];
  const effort={...entry,intervals};
  // Voided rows retain their historical duration so the owner can review and restore them.
  const minutes=loggedMinutes([{...effort,status:'saved'}],range,zone,range.end).minutes;
  const end=intervals.reduce((latest,span)=>span.end>latest?span.end:latest,intervals[0].end);
  return [{entry,effort,minutes,start:intervals[0].start,end}];
 });
 const counted=rows.filter(row=>!row.entry.voidedAt).map(row=>row.effort);
 return {rows,minutes:loggedMinutes(counted,range,zone,range.end).minutes};
}

/** PLAN §6.13 Log: the week strip as navigator, entries grouped by day with a subject bar, the time range, duration and rating
 *  dots; Edit, Split and Void per entry; Add time; Export CSV. */
export default function TimeLogV7(){
 const settings=useSettings(),projects=useProjects(),notify=useToast(),api=getStudyApi();
 const v8=isFlagOn('v8Look'),undo=useUndo();
 const zone=ownerZone(settings.data),today=civilDay(new Date(),zone);
 const [search]=useSearchParams(),candidate=search.get('day');
 const selected=candidate&&/^\d{4}-\d{2}-\d{2}$/.test(candidate)&&Number.isFinite(Date.parse(candidate+'T12:00:00Z'))?candidate:null;
 const [week,setWeek]=useState(()=>weekStartDay(selected??today)),[loaded,setLoaded]=useState<{range:StudyRange;rows:StudyEntryRecord[]}|null>(null),[status,setStatus]=useState<'loading'|'ready'|'error'>('loading'),[reload,setReload]=useState(0);
 const [editing,setEditing]=useState<StudyEntryRecord|null>(null),[voiding,setVoiding]=useState<StudyEntryRecord|null>(null),[adding,setAdding]=useState(false),[busy,setBusy]=useState(false);
 const [query,setQuery]=useState('');
 const [intent,setIntent]=useState(''),[day,setDay]=useState(today),[start,setStart]=useState('09:00'),[end,setEnd]=useState('09:50'),[problem,setProblem]=useState('');
 const revision=useSyncExternalStore(subscribeToEntries,currentEntryRevision,currentEntryRevision);
 const range=useMemo(()=>visibleLogRange(week,zone),[week,zone]);
 // Rows belong to the range they were read for; a pending or failed read of another week never exports them.
 const currentRows=loaded?.range.start===range.start&&loaded.range.end===range.end?loaded.rows:null;
 const rows=useMemo(()=>currentRows??[],[currentRows]);
 const exportReady=status==='ready'&&currentRows!==null;
 useEffect(()=>{
  let alive=true;setStatus('loading');
  const current=()=>alive&&revision===currentEntryRevision();
  void entries.read(range).then(all=>{if(current()){setLoaded({range,rows:visibleLogRecords(all)});setStatus('ready');}}).catch(()=>{if(current())setStatus('error');});
  return()=>{alive=false;};
 },[api,range,reload,revision]);
 useEffect(()=>{if(selected)setWeek(weekStartDay(selected));},[selected]);
 useEffect(()=>{if(selected&&status==='ready')document.getElementById('log-'+selected)?.scrollIntoView?.({block:'start'});},[selected,status,rows]);
 const days=useMemo(()=>Array.from({length:7},(_,index)=>addDays(week,index)),[week]);
 const look=(entry:StudyEntryRecord)=>{const project=projects.data?.find(row=>row.id===entry.projectId);return {klass:subjectClass(kitSubject(project?.subject.name??'')),path:project?.title??null};};
 const byDay=useMemo(()=>new Map(days.map(day=>[day,entriesForDay(rows,day,zone)])),[days,rows,zone]);
 const term=v8?query.trim().toLocaleLowerCase():'';
 const matches=(entry:StudyEntryRecord)=>!term||
  [entry.intent,entry.reflection,look(entry).path].some(value=>value?.toLocaleLowerCase().includes(term));
 const shownDays=days.filter(item=>byDay.get(item)?.rows.some(row=>matches(row.entry)));
 function exportCsv(){
  if(!exportReady)return;
  const href=URL.createObjectURL(new Blob([csvLog(rows,zone)],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=href;link.download='lemma-time-'+week+'.csv';document.body.append(link);link.click();link.remove();URL.revokeObjectURL(href);
 }
 async function addTime(){
  setBusy(true);setProblem('');
  try{
   if(!intent.trim())throw Error('Write what you studied.');
   await api.createManualStudyEntry({intent:intent.trim(),reflection:null,intervals:[manualFocusInterval(day,start,end,zone)]});
   setAdding(false);setIntent('');refreshAfterWrite();notify('Time added',{tone:'success'});
  }catch(error){setProblem(error instanceof Error?error.message:'Could not add the time.');}finally{setBusy(false);}
 }
 async function changeVoidState(entry:StudyEntryRecord){
  if(busy)return;
  const restoring=Boolean(entry.voidedAt);
  const change=restoring?'restore':'void', reverse=restoring?'void':'restore';
  const write=async(action:typeof change,version:number)=>action==='void'
   ?api.voidStudyEntry(entry.id,version):api.restoreStudyEntry(entry.id,version);
  setBusy(true);
  const generation=authGeneration();
  try{
   const result=await write(change,entry.version);
   if(v8&&generation!==authGeneration())return;
   setVoiding(null);refreshAfterWrite();
   const revert=async()=>{
    if(v8&&generation!==authGeneration())return;
    await write(reverse,result.record.version);
    if(!v8||generation===authGeneration())refreshAfterWrite();
   };
   const onError=()=>notify('Could not '+reverse+' the entry',{tone:'danger'});
   if(v8)undo({message:restoring?'Entry restored':'Entry voided',apply:()=>{},revert,onError});
   else notify('Entry voided',{tone:'success',action:{label:'Undo',onClick:()=>{void revert().catch(onError);}}});
  }catch{notify('Could not '+change+' the entry',{tone:'danger'});}finally{setBusy(false);}
 }
 const weekTotal=[...byDay.values()].reduce((sum,day)=>sum+day.minutes,0);
 return <main id="main-content" className="v7-page v7-log" aria-label="Time log">
  <HubHeader title={isFlagOn('v7Room')?'Log':'Progress'}><ProgressTabs current="log"/></HubHeader>
  {/* V36: the arrows sit beside the week's name, as in Calendar, so the seven days have the whole width (44 px each at 360). */}
  <div className="v7-log-week">
   <div className="v7-log-weekRow">
    <IconButton label="Previous week" onClick={()=>setWeek(addDays(week,-7))}><ChevronLeft aria-hidden="true"/></IconButton>
    <h2 className="v7-log-range" aria-live="polite">{weekRangeLabel(week,today)}</h2>
    <IconButton label="Next week" onClick={()=>setWeek(addDays(week,7))}><ChevronRight aria-hidden="true"/></IconButton>
   </div>
   <ul className="v7-log-strip" role="list" aria-label={'Week of '+formatShortDate(week,{zone})}>{days.map(item=>{const total=byDay.get(item)!.minutes;
    return <li key={item}><a href={'#/log?day='+item} className="v7-log-day" data-today={item===today||undefined} aria-label={formatLongDate(item,{zone})+': '+formatDuration(total)}>
     <small>{formatShortDate(item,{zone}).slice(0,1)}</small><span>{Number(item.slice(8,10))}</span><i style={{opacity:total?Math.min(1,.3+total/180):0}}/></a></li>;})}</ul>
  </div>
  <div className="v7-log-summary"><span>{exportReady?formatDuration(weekTotal)+' this week':status==='error'?'Week total unavailable':'Loading this week…'}</span>
   <span className="v7-log-actions">{(!v8||status!=='ready'||rows.length>0)&&<Button small onClick={()=>setAdding(true)}>Add time</Button>}
    {exportReady&&<RowMenu label="More time log actions" title="Time log" items={[{label:'Export CSV',icon:<Download aria-hidden="true"/>,onClick:exportCsv}]}/>}</span></div>
  {v8&&rows.length>0&&<input type="search" className="v7-field v8-list-search" aria-label="Search this week’s time log"
   placeholder="Search this week’s time log" value={query} onChange={event=>setQuery(event.currentTarget.value)}/>}
  {status==='loading'&&<Skeleton/>}
  {status==='error'&&<div role="alert" className="v7-progress-error"><p>Erratum: the time log didn’t load. Try again.</p><Button onClick={()=>setReload(value=>value+1)}>Retry</Button></div>}
  {status==='ready'&&(shownDays.length?shownDays.reverse().map(item=><section key={item} id={'log-'+item} className="v7-log-group" data-selected={item===selected||undefined} aria-label={formatLongDate(item,{zone})}>
   <h2 className="v7-eyebrow">{formatLongDate(item,{zone})}</h2>
   <ul>{byDay.get(item)!.rows.filter(row=>matches(row.entry)).map(({entry,start,end,minutes})=>{const {klass,path}=look(entry);return <li key={entry.id} className={'v7-log-row '+klass} data-voided={entry.voidedAt?'true':undefined}>
    <span className="v7-log-bar" aria-hidden="true"/>
    <div className="v7-log-body"><strong>{entry.intent}</strong>
     <small>{formatClock(start,{zone})+'–'+formatClock(end,{zone})+' · '}{formatDuration(minutes)}{path?' · '+path:''}</small>
     {entry.rating!==null&&<span className="v7-log-dots" role="img" aria-label={'Rated '+entry.rating+' of 5'}>{[1,2,3,4,5].map(n=><i key={n} data-on={n<=(entry.rating??0)||undefined}/>)}</span>}
     {entry.voidedAt&&<StatusBadge tone="warning">Voided · not counted</StatusBadge>}
    </div>
    <RowMenu label={'Actions for '+entry.intent} title={entry.intent} items={entry.voidedAt?[{label:'Restore',icon:<RotateCcw aria-hidden="true"/>,onClick:()=>{if(v8)void changeVoidState(entry);else setEditing(entry);}}]:[
     {label:'Edit',icon:<Pencil aria-hidden="true"/>,onClick:()=>setEditing(entry)},
     {label:'Split',icon:<Scissors aria-hidden="true"/>,onClick:()=>setEditing(entry)},
     {label:'Void',icon:<Ban aria-hidden="true"/>,onClick:()=>{if(v8)void changeVoidState(entry);else setVoiding(entry);}},
    ]}/>
   </li>;})}</ul></section>):term?<EmptyMoment title="No matching entries" action={{label:'Clear search',onClick:()=>setQuery('')}}/>
    :<EmptyMoment title="No study time this week" action={v8?{label:'Add time',onClick:()=>setAdding(true)}:undefined}>
     Focus sessions land here. Use Add time for study you did without the timer.
    </EmptyMoment>)}
  {editing&&<EntrySheetV7 key={editing.id+'-'+editing.version} entry={editing} busy={busy} zone={zone} onClose={()=>setEditing(null)} onChange={async()=>{setEditing(null);refreshAfterWrite();}}/>}
  <Sheet open={!!voiding} onClose={()=>setVoiding(null)} title={voiding?'Void “'+voiding.intent+'”?':'Void entry'}
   footer={<><Button variant="ghost" onClick={()=>setVoiding(null)}>Keep entry</Button><Button variant="primary" destructive loading={busy} onClick={()=>{if(voiding)void changeVoidState(voiding);}}>Void entry</Button></>}>
   <p>Its time stops counting. You can restore it from the log.</p>
  </Sheet>
  <Sheet open={adding} onClose={()=>setAdding(false)} title="Add time" footer={<Button variant="primary" loading={busy} onClick={()=>{void addTime();}}>Add time</Button>}>
   <div className="v7-log-add">
    <Field label="What you studied" value={intent} onChange={event=>setIntent(event.target.value)} placeholder="e.g. Read Rudin ch. 2"/>
    <DatePicker label="Day" value={day} onChange={setDay}/>
    <TimeRange ruler start={start} end={end} onChange={(from,to)=>{setStart(from);setEnd(to);}}/>
    {problem&&<p role="alert" className="v7-error">{problem}</p>}
   </div>
  </Sheet>
 </main>;
}
