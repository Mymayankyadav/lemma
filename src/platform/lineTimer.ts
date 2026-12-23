import {authGeneration,onAccountChange} from '../data/authBoundary';
import {subscribeDeviceSession} from '../data/deviceSession';
import {deviceLines,type WrittenLine} from '../data/line/lines';
import {outboxBinding,outboxStorage} from '../data/outbox';
import {getStudyApi} from '../data/study';
import type {NewStudyEntry,StudyApi,StudyEntryRecord,StudyTimerConfig,StudyTimerMode} from '../data/study/contract';
import type {LemmaNativePlugin} from './bridge';

export const LINE_TIMER_CHANGED='lemma:line-timer-changed';
export interface LineTimerOverlap {
  operationId:string;
  localEntryId:string;
  savedEntryId:string;
  otherEntryIds:string[];
  startedAt:string;
  endedAt:string;
}
export type OfflineStudyStart=NewStudyEntry&{operationId:string;mode?:StudyTimerMode;config?:StudyTimerConfig};
export type LineTimerAction='pause'|'resume'|'break'|'finish'|'save';
type Patch={reflection?:string|null;rating?:StudyEntryRecord['rating']};
type Expected={id:string;version:number};
type Thought={id:string;operationId:string;text:string;attempted?:boolean};
type Timer={operationId:string;owner:string;entry:StudyEntryRecord;nativeIds:string[];thoughts:Thought[];
  attempted?:boolean;savedEntryId?:string;overlapChecked?:boolean;review?:LineTimerOverlap};
export type WaitingLineTimer=Pick<Timer,'operationId'|'entry'|'review'|'attempted'|'savedEntryId'>;
type Store=NonNullable<Parameters<typeof deviceLines>[0]>;
type Binding=NonNullable<ReturnType<typeof outboxBinding>>;
type Native=Pick<LemmaNativePlugin,'timerPendingActions'|'timerAckActions'>;
type SendThought=(text:string,entryId:string,operationId:string)=>Promise<unknown>;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const changed=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event(LINE_TIMER_CHANGED));};
const active=(entry:StudyEntryRecord)=>entry.status==='running'||entry.status==='paused';
const duration=(value:unknown,fallback:number)=>Math.max(1,Number(value)||fallback)*60_000;

function instant(at:number){
  if(!Number.isFinite(at)||at<0)throw Error('Open the timer again.');
  return new Date(at).toISOString();
}
function decode(row:WrittenLine,owner:string):Timer{
  const timer:Timer=JSON.parse(row.text);
  if(timer.owner!==owner||timer.operationId!==row.id||!uuid.test(timer.operationId)||
    timer.entry?.id!==row.id||!Array.isArray(timer.entry.intervals)||!Array.isArray(timer.nativeIds)||
    !Array.isArray(timer.thoughts))throw Error('Open the timer again.');
  return timer;
}
function transition(timer:Timer,action:LineTimerAction,at:number,patch:Patch={}):Timer{
  const entry=timer.entry;
  if(!active(entry))return timer;
  const when=instant(at);
  if(at<Date.parse(entry.updatedAt))throw Error('The timer changed after this action.');
  const last=entry.intervals.at(-1),onBreak=last?.kind==='break'&&last.end===null;
  if((action==='pause'&&entry.status==='paused')||
    (action==='pause'&&onBreak)||
    (action==='resume'&&entry.status==='running'&&!onBreak)||
    (action==='break'&&onBreak))return timer;
  const intervals=entry.intervals.map(interval=>interval.end===null?{...interval,end:when}:interval);
  if(action==='resume'||action==='break')intervals.push({id:crypto.randomUUID(),kind:action==='break'?'break':'focus',start:when,end:null});
  const status=action==='save'?'saved':action==='pause'||action==='finish'?'paused':'running';
  if(action==='save'&&!intervals.some(interval=>interval.kind==='focus'&&interval.end&&Date.parse(interval.end)>Date.parse(interval.start))){
    throw Error('Study for a moment before saving.');
  }
  let phaseEndsAt=entry.phaseEndsAt;
  if(action==='break')phaseEndsAt=entry.mode==='open'?null:instant(at+duration(entry.config?.break_minutes,5));
  if(action==='resume'&&last?.kind==='break')phaseEndsAt=entry.mode==='pomodoro'?instant(at+duration(entry.config?.focus_minutes,25)):null;
  return {...timer,entry:{...entry,...(action==='save'?patch:{}),status,version:entry.version+1,intervals,
    phase:action==='break'?'break':'focus',phaseEndsAt,
    cycle:(entry.cycle??1)+(action==='resume'&&last?.kind==='break'?1:0),updatedAt:when,savedAt:action==='save'?when:null}};
}
function overlaps(timer:Timer,entries:StudyEntryRecord[],now:number):LineTimerOverlap|undefined{
  const local=timer.entry.intervals.filter(interval=>interval.kind==='focus'&&interval.end);
  const matches:{id:string;from:number;to:number}[]=[];
  for(const entry of entries){
    if(entry.id===timer.savedEntryId||entry.id===timer.entry.id||entry.status==='discarded'||entry.voidedAt)continue;
    for(const left of local)for(const right of entry.intervals){
      if(right.kind!=='focus')continue;
      const from=Math.max(Date.parse(left.start),Date.parse(right.start));
      const to=Math.min(Date.parse(left.end!),right.end===null?now:Date.parse(right.end));
      if(from<to)matches.push({id:entry.id,from,to});
    }
  }
  if(!matches.length||!timer.savedEntryId)return;
  return {operationId:timer.operationId,localEntryId:timer.entry.id,savedEntryId:timer.savedEntryId,
    otherEntryIds:[...new Set(matches.map(match=>match.id))],startedAt:instant(Math.min(...matches.map(match=>match.from))),
    endedAt:instant(Math.max(...matches.map(match=>match.to)))};
}

/** The ordinary sealed queue provides storage; this collection holds timer intervals, never inferred minutes. */
export function deviceLineTimers(storage:Store=outboxStorage,scope:()=>Binding|null=outboxBinding,
  now:()=>number=Date.now,api:()=>StudyApi=getStudyApi){
  const records=deviceLines(storage,()=>scope()?.key??null,now,'timers:');
  let pending:Promise<unknown>=Promise.resolve();
  function run<T>(action:(owner:string,current:()=>boolean)=>Promise<T>,hidden?:()=>T){
    const before=scope(),generation=authGeneration();
    const current=()=>!!before&&before.key===scope()?.key&&before.owner===scope()?.owner&&generation===authGeneration();
    const apply=async():Promise<T>=>{
      if(before&&current())return action(before.owner,current);
      if(hidden)return hidden();
      throw Error('Open your account again.');
    };
    const next=pending.then(async()=>typeof navigator!=='undefined'&&navigator.locks?
      navigator.locks.request('lemma-line-timers',apply):apply());
    pending=next.catch(()=>{});
    return next;
  }
  async function read(owner:string,current:()=>boolean){
    const rows=await records.read();
    return current()?rows.map(row=>decode(row,owner)).sort((a,b)=>Date.parse(a.entry.createdAt)-Date.parse(b.entry.createdAt)):[];
  }
  async function write(timer:Timer,current:()=>boolean){
    if(!current())throw Error('Open your account again.');
    await records.record({id:timer.operationId,at:now(),text:JSON.stringify(timer),page:'',parts:[]});
    if(!current())throw Error('Open your account again.');
    changed();
  }
  async function remove(id:string,current:()=>boolean){
    if(!current())return;
    await records.update(rows=>rows.filter(row=>row.id!==id));
    if(current())changed();
  }
  function listLineTimers():Promise<WaitingLineTimer[]>{
    return run(async(owner,current)=>(await read(owner,current)).map(({operationId,entry,review,attempted,savedEntryId})=>({
      operationId,entry,review,attempted,savedEntryId,
    })),()=>[]);
  }
  function readLineTimer():Promise<StudyEntryRecord|null>{
    return run(async(owner,current)=>(await read(owner,current)).find(timer=>active(timer.entry))?.entry??null,()=>null);
  }
  function startOfflineTimer(input:OfflineStudyStart,at=now()):Promise<StudyEntryRecord>{
    const request=structuredClone(input);
    return run(async(owner,current)=>{
      if(!uuid.test(request.operationId))throw Error('Open the timer again.');
      if(typeof request.intent!=='string'||!request.intent.trim()||!['timer','manual'].includes(request.source)){
        throw Object.assign(Error('Study intent and source are required.'),{code:'invalid'});
      }
      request.intent=request.intent.trim();
      const timers=await read(owner,current),prior=timers.find(timer=>timer.operationId===request.operationId);
      if(prior){
        const fields=['intent','subjectId','projectId','checkpointId','sessionId','calendarBlockId','presetId'] as const;
        if(fields.some(field=>(prior.entry[field]??null)!==(request[field]??null))||
          (request.startedAt!==undefined&&Date.parse(request.startedAt)!==Date.parse(prior.entry.createdAt))||
          (request.mode!==undefined&&request.mode!==prior.entry.mode)||
          (request.config!==undefined&&JSON.stringify(request.config)!==JSON.stringify(prior.entry.config))){
          throw Error('This timer has changed.');
        }
        return prior.entry;
      }
      if(timers.some(timer=>active(timer.entry)))throw Error('A timer is already running on this phone.');
      if(timers.length>=30)throw Error('Save a waiting timer first.');
      const when=instant(request.startedAt===undefined?at:Date.parse(request.startedAt));
      const entry:StudyEntryRecord={id:request.operationId,intent:request.intent,source:'timer',status:'running',
        reflection:null,rating:null,version:1,createdAt:when,updatedAt:when,savedAt:null,approximate:false,
        subjectId:request.subjectId,projectId:request.projectId,checkpointId:request.checkpointId,sessionId:request.sessionId,
        calendarBlockId:request.calendarBlockId,presetId:request.presetId,mode:request.mode??'open',config:request.config??{},
        phaseEndsAt:request.mode==='pomodoro'?instant(Date.parse(when)+duration(request.config?.focus_minutes,25)):null,
        phase:'focus',cycle:1,intervals:[{id:crypto.randomUUID(),kind:'focus',start:when,end:null}]};
      await write({operationId:request.operationId,owner,entry,nativeIds:[],thoughts:[]},current);
      return entry;
    });
  }
  function changeLineTimer(action:LineTimerAction,at=now(),patch:Patch={},expected?:Expected):Promise<StudyEntryRecord|null>{
    return run(async(owner,current)=>{
      const timer=(await read(owner,current)).find(item=>active(item.entry));
      if(expected&&(!timer||timer.entry.id!==expected.id||timer.entry.version!==expected.version)){
        throw Object.assign(Error('The timer changed after this action.'),{code:'conflict'});
      }
      if(!timer)return null;
      const updated=transition(timer,action,at,patch);
      if(updated!==timer)await write(updated,current);
      return updated.entry;
    });
  }
  function discardLineTimer(operationId:string,expectedVersion?:number){
    return run(async(owner,current)=>{
      const timer=(await read(owner,current)).find(item=>item.operationId===operationId);
      if(timer&&expectedVersion!==undefined&&timer.entry.version!==expectedVersion){
        throw Object.assign(Error('The timer changed after this action.'),{code:'conflict'});
      }
      if(timer?.attempted)throw Error('Reconnect to finish saving this time.');
      await remove(operationId,current);
    });
  }
  function parkLineThought(id:string,text:string,operationId:string){
    return run(async(owner,current)=>{
      if(!uuid.test(operationId)||!text.trim())throw Error('Write the thought again.');
      const timer=(await read(owner,current)).find(item=>item.entry.id===id&&active(item.entry));
      if(!timer)throw Object.assign(Error('The timer changed after this action.'),{code:'conflict'});
      const thought=timer.thoughts.find(item=>item.id===operationId);
      if(thought){
        if(thought.text!==text.trim())throw Error('This thought has changed.');
        return;
      }
      await write({...timer,thoughts:[...timer.thoughts,{id:operationId,operationId,text:text.trim()}]},current);
    });
  }
  function unparkLineThought(id:string,operationId:string){
    return run(async(owner,current)=>{
      const timer=(await read(owner,current)).find(item=>item.entry.id===id);
      const thought=timer?.thoughts.find(item=>item.id===operationId);
      if(!timer||!thought||thought.attempted){
        throw Object.assign(Error('This thought has already been sent or changed.'),{code:'conflict'});
      }
      await write({...timer,thoughts:timer.thoughts.filter(item=>item.id!==operationId)},current);
    });
  }
  function keepLineTimers(operationId:string){
    return run(async(owner,current)=>{
      const timer=(await read(owner,current)).find(item=>item.operationId===operationId);
      if(!timer?.review)return;
      if(timer.thoughts.length)await write({...timer,review:undefined},current);
      else await remove(operationId,current);
    });
  }
  async function applyNative(native:Native,owner:string,current:()=>boolean){
    const {actions}=await native.timerPendingActions();
    let finish=false;
    for(const action of [...(Array.isArray(actions)?actions:[])].sort((a,b)=>a.at-b.at)){
      if(!current())break;
      const timer=(await read(owner,current)).find(item=>item.entry.id===action.entryId);
      if(!timer||(action.ownerId&&action.ownerId!==owner))continue;
      let updated=timer;
      if(!timer.nativeIds.includes(action.id)){
        if(action.action==='thought'){
          if(action.text?.trim())updated={...timer,thoughts:[...timer.thoughts,{id:action.id,
            operationId:uuid.test(action.id)?action.id:crypto.randomUUID(),text:action.text.trim()}]};
        }else if(Number.isFinite(action.at)&&action.at>=Date.parse(timer.entry.updatedAt)){
          updated=transition(timer,action.action,action.at);
        }
        updated={...updated,nativeIds:[...updated.nativeIds,action.id]};
        await write(updated,current);
      }
      if(!current())break;
      await native.timerAckActions({ids:[action.id]});
      if(action.action==='finish')finish=true;
    }
    return finish;
  }
  function replayLineTimers(onOverlap:(review:LineTimerOverlap)=>void,native?:Native,createThought?:SendThought){
    return run(async(owner,current)=>{
      const finish=native?await applyNative(native,owner,current):false;
      let saved=0;
      for(let timer of await read(owner,current)){
        if(!current())break;
        if(timer.entry.status!=='saved')continue;
        if(!timer.savedEntryId){
          timer={...timer,attempted:true};
          await write(timer,current);
          if(!current())break;
          const entry=timer.entry;
          const {record}=await api().createManualStudyEntry({operationId:timer.operationId,intent:entry.intent,
            subjectId:entry.subjectId,projectId:entry.projectId,checkpointId:entry.checkpointId,sessionId:entry.sessionId,
            reflection:entry.reflection,rating:entry.rating,
            intervals:entry.intervals.filter(interval=>interval.end&&Date.parse(interval.end)>Date.parse(interval.start))
              .map(interval=>({kind:interval.kind,start:interval.start,end:interval.end!}))}).catch(async(error:unknown)=>{
                if(current()&&error&&typeof error==='object'&&'writeRejected' in error&&error.writeRejected===true){
                  await write({...timer,attempted:false},current);
                }
                throw error;
              });
          if(!current())break;
          timer={...timer,savedEntryId:record.id};
          await write(timer,current);
          saved++;
        }
        if(!timer.overlapChecked){
          if(!current())break;
          const intervals=timer.entry.intervals;
          const entries=await api().listStudyEntries({start:intervals[0].start,end:timer.entry.savedAt!});
          if(!current())break;
          timer={...timer,overlapChecked:true,review:overlaps(timer,entries,now())};
          await write(timer,current);
        }
        for(const thought of [...timer.thoughts]){
          if(!current())break;
          if(!createThought)throw Error('Open the timer again to save its thoughts.');
          timer={...timer,thoughts:timer.thoughts.map(item=>item.id===thought.id?{...item,attempted:true}:item)};
          await write(timer,current);
          if(!current())break;
          await createThought(thought.text,timer.savedEntryId!,thought.operationId);
          if(!current())break;
          timer={...timer,thoughts:timer.thoughts.filter(item=>item.id!==thought.id)};
          await write(timer,current);
        }
        if(!current())break;
        if(timer.review)onOverlap(timer.review);
        else if(!timer.thoughts.length)await remove(timer.operationId,current);
      }
      return {saved,finish};
    },()=>({saved:0,finish:false}));
  }
  function watchLineTimerOwner(){
    let previous=scope();
    const refresh=()=>{
      const next=scope(),prior=previous;
      previous=next;
      if(prior&&prior.key!==next?.key)void records.clear(prior.key).then(changed).catch(()=>{});
    };
    const stopSession=subscribeDeviceSession(refresh),stopAccount=onAccountChange(refresh);
    return ()=>{stopSession();stopAccount();};
  }
  return {startOfflineTimer,readLineTimer,changeLineTimer,discardLineTimer,parkLineThought,unparkLineThought,listLineTimers,keepLineTimers,
    replayLineTimers,watchLineTimerOwner};
}

const timers=deviceLineTimers();
export const {startOfflineTimer,readLineTimer,changeLineTimer,discardLineTimer,parkLineThought,unparkLineThought,listLineTimers,keepLineTimers,
  replayLineTimers,watchLineTimerOwner}=timers;
