import {lazy,Suspense,useMemo,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {useLocation,useNavigate,useSearchParams} from 'react-router';
import {LinePage} from '../../../app/line/Page';
import {done} from '../../../app/line/doneCard';
import {getApi} from '../../../data';
import {authGeneration} from '../../../data/authBoundary';
import {getDayPlanApi} from '../../../data/day-plans';
import {useHome,useSettings} from '../../../data/hooks';
import {getMode,getDemoProfile} from '../../../data/mode';
import {getMoneyApi,makeMoneyCommand} from '../../../data/money';
import {getStudyApi} from '../../../data/study';
import {getTaskApi} from '../../../data/tasks';
import {setTaskPartDone,type TaskRecord} from '../../../data/tasks/contract';
import {deviceBusyBlocks} from '../../../platform/calendar';
import {Button,IconButton,KolamLine,PageHead,Row,Rows} from '../../../ui/line';
import {subjectClass} from '../../../ui/line/subjects';
import {dateOf} from '../../../ui/line/words';
import {commandApplied} from '../../money/actions';
import {commitPlannerSelection} from '../../planner/commit';
import {selectPlannerPlacements} from '../../planner/selection';
import {localClockInstant,localWallParts} from '../../time-log/local-time';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {writeTick} from './actions';
import {dayThings} from './dayThings';
import {sendThought} from './leftOver';
import {readOrigin} from './origin';
import {refreshReminders} from './restDay';
import {readRoom,type ThingFacts} from './thingFacts';
import {courseLink,partCount,roomWords,thingWords,type Edit} from './thingWords';
import {ThingMenu} from './ThingMenu';
import {taskThing,useDayFacts} from './useDayFacts';
import './thing.css';

const TaskSheet=lazy(()=>import('../../tasks/v7/TaskSheetV7'));
const Planner=lazy(()=>import('../../planner/V7PlannerSheet'));
type Command=Edit|'parts'|'back'|'more'|'time'|'complete'|'drop'|'task';
export type ThingActions={act:(command:Command)=>void;part:(id:string)=>void;go:(href:string)=>void};

function Parts({task,actions,subject}:{task:TaskRecord;actions:ThingActions;subject?:string}){
  const parts=task.parts??[];
  const total=parts.length;
  if(!total)return null;
  const count=parts.filter(part=>part.done).length;
  const label=count+' of '+total;
  const compact=total>=7;
  const size=compact?Math.max(3,Math.floor(240/total)):48;
  const order=[...parts.filter(part=>part.done),...parts.filter(part=>!part.done)];
  return <div className="ln-thing-parts" data-subject={subjectClass(subject??'')}>
    <div className="ln-thing-dots">
      <KolamLine total={total} done={count} unit={size} width={size*total+6} height={64} shape="row"
        stroke={compact?Math.min(size*.15,4.4):4.4} dot={compact?Math.min(size*.17,4.6):4.6} label={label+' parts done'}/>
      <div className="ln-thing-buttons">{compact?<button type="button" aria-label={'Parts, '+label} onClick={()=>actions.act('parts')}/>:
        order.map(part=><button type="button" key={part.id} role="checkbox" aria-checked={part.done}
          aria-label={part.title} onClick={()=>actions.part(part.id)}/>)}</div>
    </div><span>{label}</span>
  </div>;
}

export function ThingView({facts,actions}: {facts?:ThingFacts;actions:ThingActions}) {
  if(!facts)return <LinePage label="Thing" className="ln-thing">
    <PageHead title="This is not here any more" onBack={()=>actions.act('back')}/>
    <Button to="/">Back to today</Button>
  </LinePage>;
  const {item,task,file,origin}=facts;
  const {act,go}=actions;
  const route=courseLink(task?.link);
  const room=roomWords(facts);
  const completed=item.doneAt!==undefined;
  const finished=task?.parts?.length&&task.parts.every(part=>part.done);
  const buttons:Partial<Record<typeof item.kind,string>>={task:'All done',bill:'Paid',parcel:'I have it',mail:'Answered',supply:'Bought'};
  const message=facts.messageId&&'/life/mail?message='+encodeURIComponent(facts.messageId);
  const tutor=facts.slug?'/p/'+encodeURIComponent(facts.slug):'/study';
  return <LinePage label={item.title} className="ln-thing" placeholder={task?'“Due Saturday now”':'Write one line'}>
    <PageHead title={item.title} onBack={()=>act('back')} actions={task?
      <IconButton icon="more" label="Move, split, cancel or delete" size={24} onClick={()=>act('more')}/>:undefined}/>
    <section className="ln-thing-content">
      <div className="ln-thing-words">{thingWords(facts).map((sentence,i)=>
        <span className="ln-thing-sentence" key={i}>{sentence.map((word,j)=>typeof word==='string'?<span className={word.trim().length>1?'ln-thing-prose':undefined} key={j}>{(i>0&&j===0?' ':'')+word}</span>:
          <span className="ln-edit-word" key={j}><span aria-hidden="true">{word.text}</span><button type="button" aria-label={word.text} onClick={()=>act(word.edit)}/></span>)}</span>)}</div>
      {task&&<Parts task={task} actions={actions} subject={item.subject}/>}
      {!completed&&<div className="ln-thing-actions">
        {task&&!finished&&<Button kind={room.edge?'outline':'primary'}
          onClick={()=>act(room.edge?'details':item.minutes?'time':'length')}>{room.label}</Button>}
        {buttons[item.kind]&&<Button kind={task&&!finished?'outline':'primary'} onClick={()=>act('complete')}>{buttons[item.kind]}</Button>}
        {item.kind==='bill'&&<Button kind="outline" onClick={()=>act('details')}>Find a day for it</Button>}
        {item.kind==='thought'&&<><Button onClick={()=>act('task')}>A task from it</Button>
          <Button kind="outline" onClick={()=>act('drop')}>Drop</Button></>}
      </div>}
      {task&&!completed&&room.text&&<p>{room.text}{facts.room?.kind==='split'&&<Button small kind="quiet" onClick={()=>act('time')}>Use both</Button>}</p>}
      <Rows className="ln-thing-links">
        {file&&<Row icon="file" title={file.title} sub={file.pages?'PDF, '+file.pages+(file.pages===1?' page':' pages'):undefined}
          to={'/read/'+encodeURIComponent(file.id)}/>}
        {origin&&<Row icon="at" title="Where it came from" sub={origin.text} {...(origin.href?{to:origin.href}:{})}/>}
        {route&&<Row icon="globe" title="The course page" sub={route.label}
          onClick={()=>window.open(route.href,'_blank','noopener,noreferrer')}/>}
        {task&&<Row icon="chat" title="Work on it with the tutor" onClick={()=>go(tutor+'?task='+encodeURIComponent(task.id))}/>}
        {task&&<Row icon="pencil" title="Every detail" sub="Priority, repeats, reminders, notes" onClick={()=>act('details')}/>}
        {item.kind==='bill'&&<Row icon="pencil" title="Every detail" sub="Money" to="/money/bills"/>}
        {item.kind==='supply'&&<Row icon="bag" title="The list" to="/money/supplies"/>}
        {item.kind==='mail'&&message&&<Row icon="mail" title="The mail" to={message}/>}
      </Rows>
    </section>
  </LinePage>;
}

type Preview=Awaited<ReturnType<typeof readRoom>>;
type Move={start:string;end:string;date:string};
function PlaceTask({value,onClose,onSaved}:{value:Preview;onClose:()=>void;onSaved:()=>void}){
  const {room,snapshot}=value;
  const preview='preview' in room?room.preview:null;
  const [selected,select]=useState(()=>new Set(preview?.placements.map(p=>p.taskId+':'+p.part)));
  const [overrides,adjust]=useState(new Map<string,Move>());
  const [error,fail]=useState<string|null>(null);
  const [busy,wait]=useState(false);
  const operation=useRef<string|null>(null);
  const {zone,from,through}=snapshot;
  const selection=useMemo(()=>preview?selectPlannerPlacements(preview,selected,overrides):null,[preview,selected,overrides]);
  function move(key:string,part:'date'|'start'|'end',value:string,original:Move){
    const prior=overrides.get(key)??original;
    const local=localWallParts(prior.start,zone);
    const date=part==='date'?value:local.day;
    const start=localClockInstant(date,part==='start'?value:local.clock,zone);
    const duration=Date.parse(prior.end)-Date.parse(prior.start);
    if(!start||!Number.isFinite(duration))return;
    const end=part==='end'?localClockInstant(date,value,zone):new Date(Date.parse(start)+duration).toISOString();
    if(!end)return;
    adjust(new Map(overrides).set(key,{date,start,end}));
  }
  async function save(){
    if(!selection||busy||!selection.selected.length)return;
    const current=todayActionScope();
    wait(true);fail(null);
    try{
      const starts=selection.selected.map(p=>p.start).sort(),ends=selection.selected.map(p=>p.end).sort();
      const phone=await deviceBusyBlocks(starts[0],ends.at(-1)!,zone);
      if(!current())return;
      if(selection.selected.some(p=>phone.some(b=>b.startsAt<p.end&&b.endsAt>p.start)))throw Error('Busy');
      operation.current??=crypto.randomUUID();
      const plans=getDayPlanApi();
      const receipt=await commitPlannerSelection({...snapshot,selection},
        {tasks:getTaskApi(),study:getStudyApi(),plans},operation.current);
      if(!current())return;
      onSaved();onClose();
      const no=receipt.actionNo;
      done({title:'Added to your calendar',onUndo:no?()=>{if(current())void plans.undoPlacements(no).then(onSaved,()=>{
        if(current())done({title:'The calendar changed.',fault:true});
      });}:undefined});
    } catch {if(current())fail('The calendar changed. Check the time again.');}
    finally {if(current())wait(false);}
  }
  return <Planner anchor={from} zone={zone} busy={busy} loading={false} error={error} selectionError={null}
    preview={preview} tasks={snapshot.tasks} selected={selected} overrides={overrides} unplaced={preview?.unplaced??[]}
    count={selection?.selected.length??0} rangeDays={Math.round((Date.parse(through)-Date.parse(from))/86400000)+1}
    onClose={onClose} onCommit={()=>void save()} onToggle={(key,on)=>select(prev=>{
      const next=new Set(prev);if(on)next.add(key);else next.delete(key);return next;
    })} onMove={move} onRange={()=>fail('Open the calendar to plan a different date.')}/>;
}

export default function Thing(){
  const [params]=useSearchParams(),go=useNavigate(),location=useLocation(),client=useQueryClient();
  const kind=params.get('kind'),id=params.get('id')??'';
  const home=useHome(),settings=useSettings();
  const {facts,actions,records,blank}=useDayFacts();
  const {zone,now}=facts;
  const [sheet,show]=useState<Command|null>(null);
  const busy=useRef(false);
  const key=['home','line-thing',getMode(),getDemoProfile(),authGeneration(),kind,id];
  const taskRequest=useQuery({queryKey:[...key,'task'],enabled:kind==='task'&&!!id,retry:false,queryFn:()=>getTaskApi().getTask(id)});
  const task=taskRequest.data??undefined;
  const existing=dayThings(facts).things.find(item=>item.id===id&&item.kind===kind);
  const project=home.data?.projects.find(p=>p.id===task?.projectId);
  const item=task?{...taskThing(task,zone),subject:project?.subject.name??existing?.subject}:existing;
  const room=useQuery({queryKey:[...key,'room',task?.version,zone,dateOf(now,zone)],retry:false,gcTime:0,meta:{persist:false},
    enabled:!!task?.estimateMinutes&&!task.completedAt&&!!settings.data,queryFn:()=>readRoom(task!,Date.now(),zone,settings.data?.planning)});
  const origin=useQuery({queryKey:[...key,'origin'],enabled:!!item&&!!kind&&!!id,retry:false,queryFn:async()=>await readOrigin(kind!,id,now,zone)??null});
  const file=useQuery({queryKey:[...key,'sheet',task?.fileId,project?.slug],enabled:!!task?.fileId&&!!project,retry:false,queryFn:async()=>{
    const detail=await getApi().getProject(project!.slug);
    const source=detail.sources.find(s=>s.id===task?.fileId);
    return source?{id:source.id,title:source.title,pages:source.pageCount}:null;
  }});
  const detail:ThingFacts|undefined=item?{item,task,zone,now,origin:origin.data??undefined,file:file.data??undefined,
    room:room.data?.room,slug:project?.slug,messageId:kind==='mail'?id:undefined}:undefined;
  const retry=()=>{refreshReminders();void client.invalidateQueries({queryKey:['home']});void client.invalidateQueries({queryKey:['tasks']});};
  const fail=()=>{retry();done({title:'This changed on another device.',fault:true});};
  function back(){
    if(location.state?.fromList)void go(-1);
    else void go('/');
  }
  async function mark(partId:string){
    const part=task?.parts?.find(p=>p.id===partId);
    if(!task||!part||busy.current)return;
    const current=todayActionScope();
    busy.current=true;
    try{
      const api=getTaskApi(),{record}=await setTaskPartDone(api,task,partId,!part.done);
      if(!current())return;
      client.setQueryData([...key,'task'],record);retry();
      const parts=record.parts??[];
      done({title:partCount(parts.filter(p=>p.done).length,parts.length),onUndo:()=>{
        if(!current()||!api.updateTaskExtra)return;
        void api.updateTaskExtra(id,record.version,{parts:parts.map(p=>p.id===partId?{...p,done:part.done}:p)})
          .then(()=>{if(current())retry();},()=>{if(current())fail();});
      }});
    } catch {if(current())fail();}finally{busy.current=false;}
  }
  async function finish(command:Command){
    if(busy.current||!item)return;
    const current=todayActionScope();
    busy.current=true;
    try{
      let reverse:(()=>Promise<void>)|undefined;
      if(item.kind==='thought')reverse=await sendThought(item,command==='task',now,zone);
      else if(item.kind==='supply'){
        const api=getMoneyApi();
        const row=(await api.snapshot()).shoppingList?.find(r=>r.supplyId===item.id&&r.status==='needed');
        if(!current())return;
        if(!row){void go('/money/supplies');return;}
        const result=await api.command(makeMoneyCommand('supply_list_items','mark_bought',{},row.id,row.version));
        if(!commandApplied(result))throw Error('The list changed.');
      }else if(existing||task){
        reverse=await writeTick(existing??{...item,open:'',tick:true,state:'open'},
          {...records,tasks:task?[task]:records.tasks});
      }
      if(!current())return;
      retry();back();
      done({title:command==='drop'?'Dropped':command==='task'?'A task for tomorrow':item.title+', done',
        onUndo:reverse?()=>{if(current())void reverse().then(retry,fail);}:undefined});
    }catch{if(current())fail();}finally{busy.current=false;}
  }
  function act(command:Command){
    if(command==='back')return back();
    if(['complete','drop','task'].includes(command))return void finish(command);
    if(command==='time'&&room.data&&'preview' in room.data.room)return show('time');
    if(task)return show(command==='more'||command==='parts'?command:'details');
    if(kind==='mail')void go('/life/mail?message='+encodeURIComponent(id));
    else if(kind==='supply')void go('/money/supplies');
    else if(kind==='bill')void go('/money/bills');
    else void go('/life/activity');
  }
  if(blank||taskRequest.isLoading)return <LinePage label="Thing"><div role="status">Opening…</div></LinePage>;
  return <>
    <ThingView facts={detail} actions={{act,go,part:key=>void mark(key)}}/>
    <Suspense fallback={null}>
      {task&&sheet==='details'&&<TaskSheet task={task} onDismiss={()=>show(null)} onSaved={()=>{retry();show(null);}} onConflict={fail}/>}
      {task&&sheet==='time'&&room.data&&<PlaceTask value={room.data} onClose={()=>show(null)} onSaved={retry}/>}
    </Suspense>
    {task&&(sheet==='more'||sheet==='parts')&&<ThingMenu task={task} zone={zone} initial={sheet==='parts'?'split':'menu'}
      part={id=>void mark(id)} close={()=>show(null)} edit={()=>show('details')} refresh={retry} fail={fail} back={back}
      defer={existing?tomorrow=>actions.defer?.(existing,tomorrow):undefined}/>}
  </>;
}
