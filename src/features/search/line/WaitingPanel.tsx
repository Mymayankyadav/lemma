import {useEffect,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import {done} from '../../../app/line/doneCard';
import {clock} from '../../../ui/line/words';
import {recentSession} from '../../../ui/v7/recentScope';
import {useOnline} from '../../../ui/v7/savedCopy';
import {MONEY_OUTBOX_CHANGED,listMoneyOutbox} from '../../../data/money/outbox';
import {discardWaiting,outboxOwner,type Waiting} from '../../../data/outbox';
import {discardLineTimer,listLineTimers} from '../../../platform/timer';
import {useWaitingLines} from './LineSync';
import {filesFor,type useLeft} from './left';
import {Offline} from './Offline';
import {Unfinished} from './Unfinished';
import {waitingRow,type WaitingRow} from './waiting';
import {readForBar,type PreviewInput} from './readingWords';

type Options={
  context:PreviewInput;left:ReturnType<typeof useLeft>;privatePage:boolean;
  assistant?:string;idle:boolean;opened:boolean;pull:()=>void;
};
function route(row:Waiting){
  if(row.kind==='task')return '/tasks';
  if(row.kind==='block')return '/calendar';
  if(row.kind==='line')return row.part.action.startsWith('task')?'/tasks':
    row.part.action==='timeStudied'?'/calendar':'/more/notebook';
  return '/goals';
}
export function useWaitingPanel({context,left,privatePage,assistant,idle,opened,pull}:Options) {
  const session=recentSession(),zone=context.zone;
  const online=useOnline();
  const navigate=useNavigate();
  const [all,show]=useState(false);
  const enabled=!privatePage&&opened;
  const {owner,rows}=useWaitingLines(enabled);
  const connected=online||privatePage;
  const local=enabled&&!online&&!!owner&&typeof indexedDB!=='undefined';
  const {money,tasks,blocks}=context.known;
  const moneyRows=useQuery({queryKey:['line-money',owner,session],networkMode:'always',gcTime:0,retry:false,
    enabled:local&&!!money?.enabled&&!money.locked,queryFn:listMoneyOutbox});
  const timers=useQuery({queryKey:['line-timers',owner,session],networkMode:'always',gcTime:0,retry:false,
    enabled:local,queryFn:listLineTimers});
  useEffect(()=>{
    if(!local||!money?.enabled||money.locked)return;
    const refresh=()=>void moneyRows.refetch();
    window.addEventListener(MONEY_OUTBOX_CHANGED,refresh);
    return ()=>window.removeEventListener(MONEY_OUTBOX_CHANGED,refresh);
  },[local,money?.enabled,money?.locked,moneyRows.refetch]);
  useEffect(()=>{if(!idle||!opened)show(false);},[idle,opened]);
  const drafts=left.rows.filter(row=>connected||!row.assistant);
  const title=(row:Waiting)=>row.kind==='task'?tasks?.find(task=>task.id===row.id)?.title:
    row.kind==='block'?blocks?.find(block=>block.id===row.id)?.title:row.kind==='line'?undefined:'Goals';
  const conflicts=rows.filter(row=>row.status==='conflict').map(row=>waitingRow(row,zone,title));
  const count=drafts.length+conflicts.length;
  const unfinished=enabled&&idle&&all&&!!count;
  const openList=()=>{show(true);pull();};
  const current=()=>session===recentSession()&&owner===outboxOwner();
  const fault=()=>{if(current())done({title:'Look at this line again.',fault:true});};
  const remove=(id:string)=>{
    if(!current())return;
    const draft=left.rows.find(row=>row.id===id);
    if(draft){left.remove(draft);return;}
    const timer=timers.data?.find(timer=>timer.operationId===id);
    if(timer){
      if(!timer.attempted&&timer.entry.status==='saved')void discardLineTimer(id,timer.entry.version).catch(fault);
      return;
    }
    const row=rows.find(row=>row.operationId===id);
    if(row&&owner)void discardWaiting(owner,id,row.status==='queued').catch(fault);
  };
  const open=(id:string)=>{
    if(!current())return;
    if(id==='unfinished'){openList();return;}
    const draft=left.rows.find(row=>row.id===id);
    if(draft){left.open(draft);return;}
    const row=rows.find(row=>row.operationId===id);
    if(row?.kind==='line'&&row.status==='conflict'){
      left.open({id:row.operationId,text:row.text,source:'shared',page:row.page,at:row.at});
      remove(id);
      return;
    }
    left.clear();
    void navigate(row?route(row):id.startsWith('money:')?'/money/spend':'/focus');
  };
  let panel;
  if(unfinished)panel=<Unfinished rows={drafts} open={left.open} remove={remove} zone={zone}
    conflicts={conflicts} review={open} describe={row=>{
      const file=filesFor(row);
      const part=readForBar(row.text,context).parts[0];
      return {fileNames:file?.get().items.map(item=>item.displayName),
        missing:!!row.files?.length&&!file,kind:part?.action.startsWith('task')?'task':undefined};
    }}/>;
  else if(enabled&&idle&&!online){
    const extra:WaitingRow[]=[];
    for(const row of left.rows)if(row.assistant)extra.push({id:row.id,title:row.text,sign:'lemma',
      detail:'For '+row.assistant+', written at '+clock(row.at,{zone}),remove:'Take it back'});
    if(money?.enabled&&!money.locked)for(const row of moneyRows.data??[])if(row.status==='queued')extra.push({
      id:'money:'+row.id,title:money.hidden?'Money':row.merchant||'Money',sign:'check',detail:'Already on this phone'});
    for(const row of timers.data??[])if(row.entry.status==='saved'&&!row.savedEntryId)extra.push({
      id:row.operationId,title:row.entry.intent||'Focus',detail:'Started at '+clock(row.entry.createdAt,{zone}),
      sign:'clock',remove:row.attempted?undefined:'Take it back'});
    if(count)extra.push({id:'unfinished',title:'Not finished yet',detail:String(count),sign:'pencil'});
    panel=<Offline rows={rows} connected={false} assistant={assistant} extra={extra}
      remove={remove} open={open} titleFor={title} zone={zone}/>;
  }
  return {online,unfinished,count,openList,panel};
}
