import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useNavigate} from 'react-router';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {rememberBarLine} from '../history';
import {actions,type Reading} from '../../../actions';
import {pathPlace} from '../../../actions/open';
import {ActionStopped,runAll} from '../../../actions/run';
import {first} from '../../../actions/words';
import type {PlannerPlacement} from '../../planner/model';
import type {Choice} from '../../../actions/types';
import type {LineInput} from '../../../app/line/BarHost';
import {getMode} from '../../../data/mode';
import {useOnline} from '../../../ui/v7/savedCopy';
import {needsConnection,waitForLine} from '../../../actions/offline';
import {Button,Row,Sheet} from '../../../ui/line';
import {dateOf} from '../../../ui/line/words';
import {recentSession} from '../../../ui/v7/recentScope';
import {webSearchUrl} from '../engine';
import {availableWeek,calendarSuggestion} from './barPlanner';
import {keepHere,moneyLocked,showReceipt} from './readingResult';
import {Choices} from './Choices';
import {Unsure} from './Unsure';
import {ReadingView,type Preview,type ExtraRow,type ReadingFault} from './Reading';
import {preview,chooseOne,replaceWord,tomorrowInstead,whichOne,wordOptions,type PreviewInput,type PartWords} from './readingWords';

type Input = {
  input:LineInput; session:string; reading:Reading; context:PreviewInput; enabled:boolean; money:boolean;
  clear:()=>void; openPage:(url:string)=>Promise<void>; alternative?:ReactNode;
};
type Failure=ReadingFault & {retry?:Preview};
type Edit={index:number;field:string};
type Selection={start:number;end:number};
const failed='That didn’t go through';

export function useActionReading({input,session,reading,context,enabled,money,clear,openPage,alternative}:Input) {
  const {update,page,value,frame,ask}=input;
  const {line}=reading;
  const connected=useOnline();
  const key=enabled ? JSON.stringify([session,page,value.source,line]) : '';
  const current=useRef('');
  const pending=useRef(false);
  const [busy,wait]=useState(false);
  const [shown,show]=useState('');
  const [selected,select]=useState<Reading>();
  const [slot,offer]=useState<{placement:PlannerPlacement;field:PartWords}>();
  const [omitted,omit]=useState<ReadonlySet<number>>(new Set());
  const [edit,editField]=useState<Edit>();
  const [selection,highlight]=useState<Selection>();
  const [fault,warn]=useState<Failure>();
  const [unsure,disambiguate]=useState(false);
  const [deleting,confirm]=useState<Preview>();
  const navigate=useNavigate();
  const client=useQueryClient();
  useLayoutEffect(()=>{
    current.current=key;
    select(undefined);offer(undefined);omit(new Set());editField(undefined);highlight(undefined);
    warn(undefined);disambiguate(false);confirm(undefined);
    return ()=>{current.current='';};
  },[key]);
  const active=current.current===key && key;
  const base=active && selected ? selected : reading;
  const view=active && fault?.retry || preview(base,context,active?omitted:undefined);
  if (active && slot && view.rows[0]?.part.action==='blockAdd') {
    view.rows=[{...view.rows[0],...slot.field}];
  }
  const {parts}=view.selected;
  const firstAccount=parts.some(part=>part.action==='owes'&&needsConnection(part));
  const online=connected||money&&getMode()==='demo'&&!firstAccount;
  const primary=parts.length===1?parts[0]:undefined;
  const timer=primary?.action==='timerStart' ? primary:undefined;
  const signature=key && JSON.stringify([key,parts.map(p=>[p.action,p.values,p.choices,p.asks])]);
  useLayoutEffect(()=>{
    if (!signature) return;
    const timer=window.setTimeout(()=>show(signature),120);
    return ()=>{window.clearTimeout(timer);show('');};
  },[signature]);
  const ready=!!signature && shown===signature;
  const today=dateOf(context.clock,context.zone);
  const planner=useQuery({queryKey:['calendar','bar-week',session,today,context.zone],retry:false,staleTime:15_000,
    enabled:ready && !!timer && !timer.choices.length && !timer.values.timer && !money && !view.disabled,
    queryFn:()=>availableWeek(today,context.zone,session)});
  if (!enabled) return;

  const currentOwner=()=>session===recentSession();
  const live=()=>current.current===key && currentOwner();
  const locked=()=>money && (!context.known.money?.enabled || context.known.money.locked || moneyLocked());
  const hidden=!!context.known.money?.hidden;
  const web=()=>!locked() && !hidden && !context.blurred && !!context.ledger;
  const changeText=(text:string)=>update(v=>({...v,text,touched:true,pulled:false,open:true}));
  const tryAgain=(error:unknown,attempt?:Preview)=>{
    if (!live()) return;
    if (error instanceof ActionStopped) {
      warn({title:failed,detail:error.says});
      if (error.why==='changed'||error.why==='gone') {
        select(undefined);offer(undefined);
        for (const name of ['tasks','calendar','money','home','active-study-entry']) {
          void client.invalidateQueries({queryKey:[name]});
        }
      }
    } else warn({title:failed,detail:'Nothing was changed. Your line is still here.',retry:attempt});
  };

  const apply=async(target:Preview,deleteConfirmed=false)=>{
    if (pending.current || !live() || target.disabled || target.ambiguous) return;
    if (target.locked || locked()) {void navigate('/money');return;}
    const todo=target.selected.parts;
    if (!deleteConfirmed && todo.some(p=>p.action==='taskRemove'||p.action==='blockRemove')) {
      confirm(target);
      return;
    }
    pending.current=true;
    wait(true);
    try {
      if (slot && !fault?.retry && reading.parts[0]?.action==='timerStart') {
        const latest=await availableWeek(today,context.zone,session);
        const choice=tomorrowInstead(reading.parts[0],context,latest);
        if (!live()) return;
        if (choice?.placement?.start!==slot.placement.start || choice.placement.end!==slot.placement.end) {
          throw new ActionStopped('changed','That time is no longer available.');
        }
      }
      const result=await runAll(todo,{
        getLocation:()=>live()?page:'',zone:context.zone,current:currentOwner,navigate,openAddress:openPage,
        text:line,private:line.startsWith('/')||money||frame.tone==='private',confirmed:true,deleteConfirmed,online,
        queue:online||frame.tone==='private'?undefined:waitForLine({page,zone:context.zone,at:Date.now(),line,
          studyEntryId:context.known.timer?.id,current:currentOwner,moneyLocked:()=>!!locked(),navigate}),
        get moneyLocked(){return !!locked();},moneyHidden:hidden,
        invalidate:keys=>{for (const name of keys) void client.invalidateQueries({queryKey:[name]});},
      });
      if (!currentOwner()) return;
      if (result.stopped && !result.done.length) { tryAgain(result.stopped.error,target);return; }
      if (live()) {
        if (result.stopped) {
          // Do not accidentally offer a completed part a second time.
          const left=todo.slice(result.stopped.index).map(p=>line.slice(p.start,p.end)).join('\n');
          update(v=>({...v,text:left,source:'shared',touched:true,open:false,pulled:false}));
        } else clear();
      }
      for(const part of todo.slice(0,result.done.length)){
        if(online&&!line.startsWith('/')&&(part.action==='note'||part.action==='thought')&&part.values.text)
          void rememberBarLine(part.values.text,'note',{session,private:frame.tone==='private',money});
      }
      showReceipt(target,result,session,to=>void navigate(to));
    } catch(error) {tryAgain(error,target);}
    finally { pending.current=false;wait(false); }
  };

  const {ambiguous}=view;
  const choose=(choice:Choice)=>{
    if (!ambiguous || pending.current || !live()) return;
    const chosen=chooseOne(base,ambiguous,choice);
    const next=preview(chosen,context,omitted);
    disambiguate(false);
    select(chosen);
    if (next.canEnter) void apply(next);
  };
  const protect=(text:string)=>{if (!money) ask(text);};
  if (unsure && ambiguous && active) return {dialog:<Unsure line={line} model={whichOne(base,ambiguous,context)}
    choose={choose} clear={clear} ask={()=>protect(line)} edit={()=>disambiguate(false)}
    close={()=>{disambiguate(false);update(v=>({...v,open:false,pulled:false}));}}
    neither={()=>{if (!money) changeText('note '+line);else disambiguate(false);}}/>};

  const change=(index:number,field:string)=>{
    if (!live() || pending.current || locked()) return;
    const part=base.parts[index];
    if (!part) return;
    const mark=part.marks.find(m=>m.field===field);
    warn(undefined);
    if (field==='amount'||field==='what'||!wordOptions(part,field,context).length) {
      editField(undefined);
      highlight(mark ?? {start:part.end,end:part.end});
      update(v=>({...v,pulled:false}));
    } else editField({index,field});
  };
  const auto=timer?.choices.some(c=>c.field==='path')?{index:base.parts.indexOf(timer),field:'path'}:undefined;
  const editing=active && edit || auto;
  const part=editing && base.parts[editing.index];
  const choices=part && editing && <Choices key={editing.index+editing.field}
    options={wordOptions(part,editing.field,context)}
    pick={words=>{
      editField(undefined);
      changeText(replaceWord(line,part,editing.field,words));
    }}/>;
  const extras:ExtraRow[]=[];
  const later:ExtraRow={id:'later',icon:'pencil',title:'Keep it for later',detail:'Only on this phone',
    pick:()=>{
      if (pending.current||!live()||locked()) return;
      pending.current=true;wait(true);
      void keepHere(view,page,session,money,()=>{if(live())clear();})
        .catch(error=>tryAgain(error)).finally(()=>{pending.current=false;wait(false);});
    }};
  const area=primary && actions[primary.action].area;
  if (!view.locked) {
    if (base.parts.length>1 || fault) extras.push(later);
    else if (area==='money') {
      extras.push(later);
      if (web()) extras.push({id:'web',title:'Search the web',end:'“'+line+'”',icon:'search',pick:()=>{
        if (!live() || pending.current || !web()) return;
        pending.current=true;
        void openPage(webSearchUrl(line)).then(()=>{if(live())clear();},error=>tryAgain(error))
          .finally(()=>{pending.current=false;});
      }});
    } else if (timer) {
      const suggestion=tomorrowInstead(timer,context,planner.data??null);
      const block=suggestion?.placement && calendarSuggestion(timer,suggestion.placement,context.zone);
      if (suggestion && !suggestion.placement) extras.push({id:'full',title:suggestion.title,icon:'cal'});
      if (suggestion && block) extras.push({id:'free',title:suggestion.title,icon:'cal',pick:()=>{
        if (live() && suggestion.placement) {
          select({...reading,parts:[block]});
          offer({placement:suggestion.placement,field:suggestion.field});
        }
      }});
      if (timer.values.path) {
        const place=pathPlace(timer.values.path);
        extras.push({id:'only',title:'Only open '+place.title.toLocaleLowerCase(),icon:'book',pick:()=>{
          if (live()) {clear();void navigate(place.to);}
        }});
      }
    } else if (slot) {
      extras.push(later);
    } else if (area==='tasks') {
      extras.push(later,{id:'note',title:'Keep it as a note',icon:'pencil',pick:()=>changeText('note '+line)});
    } else if ((area==='calendar' && primary?.action!=='todayLimit' && primary?.action!=='takeTodayOff') || area==='notes') {
      if (area==='calendar') extras.push(later);
      extras.push({id:'task',title:'Make it something to do instead',icon:'check',pick:()=>changeText('task '+line)});
    }
  }
  const own=parts.length>1 && parts.some(p=>actions[p.action].class==='own-yes'||p.action==='timerStart'&&p.values.timer);
  const unavailable=!online&&view.selected.parts.some(needsConnection);
  const disabled=!ready || busy || view.disabled || own || unavailable;
  const submit=()=>{
    if (disabled || !live()) return;
    if (ambiguous) disambiguate(true);
    else void apply(view);
  };
  const showing=ready && active;
  const panel=showing ? <ReadingView input={context} view={view} extras={frame.tone==='private'?extras.filter(row=>row.id!=='later'):extras} fault={fault}
    before={alternative} choices={choices} change={change} omit={index=>{
      if (pending.current) return;
      const next=new Set(omitted);
      if (next.has(index)) next.delete(index);else next.add(index);
      warn(undefined);editField(undefined);omit(next);
    }}/> : alternative && <div className="ln-write-scroll">
      <Row title={view.rows[0]?.title} sub={view.rows[0]?.detail}/>{alternative}
    </div>;
  const marks=showing && !view.locked ? view.marks.map(m=>({...m,onTap:()=>change(m.index,m.field)})):[];
  const deletion=deleting && <Sheet open title={'Delete '+first(deleting.rows.find(row=>!row.omitted)?.title??'')+'?'}
    onClose={()=>confirm(undefined)}>
    <Button onClick={()=>{confirm(undefined);void apply(deleting,true);}}>Delete</Button>
    <Button kind="quiet" onClick={()=>confirm(undefined)}>Keep it</Button>
  </Sheet>;
  return {bar:{frame:{...frame,marks},panel:<>{panel}{deletion}</>,selection,ask:protect,
    disabled,button:unavailable?'This needs a connection.':fault?.retry?'Try again':view.button,label:view.rows[0]?.title??view.button,
    submit,allowEnter:!fault && (view.canEnter||view.enter==='choose')}};
}
