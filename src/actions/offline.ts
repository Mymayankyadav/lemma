import {discardWaiting,enqueueWaiting,outboxOwner,type LineWaiting} from '../data/outbox';
import {waitingTask} from '../features/home/line/waitingConflict';
import {looksLikeBrowserSearchSecret} from '../platform/browser';
import {actions,type Part} from './index';
import {entryCommand} from './money';
import {ActionStopped,run} from './run';
import type {ActionContext,Done} from './types';

type Site={page:string;zone:string;at:number;line:string;studyEntryId?:string|null;
  current:()=>boolean;moneyLocked:()=>boolean;navigate:ActionContext['navigate']};
const waits=(part:Part)=>['note','thought','taskAdd','taskDone','taskMove','timeStudied'].includes(part.action);
export function needsConnection(part:Part) {
  return actions[part.action].offline==='needs'||part.action==='billPaid'||part.action==='buy'||
    (part.action==='owes'&&!part.values.account&&!part.choices.length&&!part.asks.includes('unlock'));
}
const offline=()=>new ActionStopped('offline','This needs a connection.');
const changed=()=>new ActionStopped('changed','This line has changed.');
const conflict=(reason:string)=>({status:'conflict',reason} as const);

/** Money owns its deadline, encrypted journal and sync policy. These rows
 * never enter the line queue, including while amounts are hidden. */
async function waitForMoney(part:Part<'income'|'spend'|'owes'>,operationId:string,site:Site):Promise<Done> {
  const {stageMoneyChange,cancelPendingMoneyChange}=await import('../features/money/pendingMoneyChanges');
  const current=()=>site.current()&&!site.moneyLocked();
  if(!current())throw changed();
  const {what,amount,date,account}=part.values;
  const category=part.action==='owes'?undefined:part.values.category;
  const incoming=part.action==='income'||(part.action==='owes'&&part.values.kind==='receivable');
  if(!date||!account||!amount||amount<1)throw offline();
  const command=entryCommand({what:what??'',amount,date,account,category},operationId,incoming);
  const message='Entry saved on this device.';
  const staged=await stageMoneyChange({kind:'capture',delivery:'outbox',commands:[command],
    refs:['capture:'+command.target.id],message});
  if(!current())throw changed();
  return {message,undoUntil:staged.deadline,open:()=>{if(current())site.navigate('/money/spend');},
    undo:async()=>{if(!current()||!await cancelPendingMoneyChange(staged.id))throw changed();}};
}

export function waitForLine(site:Site) {
  const owner=outboxOwner();
  return async (part:Part,operationId:string):Promise<Done>=>{
    if (!site.current()||!owner||owner!==outboxOwner()) throw changed();
    if (part.action==='spend'||part.action==='income'||part.action==='owes') return waitForMoney(part,operationId,site);
    if (!waits(part)||looksLikeBrowserSearchSecret(site.line)) throw offline();
    const text=site.line.slice(part.start,part.end).trim();
    if (!text) throw offline();
    const current=()=>site.current()&&owner===outboxOwner();
    if(part.action==='thought'&&part.values.text&&site.studyEntryId&&typeof indexedDB!=='undefined'){
      const timer=await import('../platform/timer');
      const local=await timer.readLineTimer();
      if(!current())throw changed();
      if(local&&local.id===site.studyEntryId){
        await timer.parkLineThought(local.id,part.values.text,operationId);
        return {message:'Kept for later',undo:()=>timer.unparkLineThought(local.id,operationId)};
      }
    }
    const entry:LineWaiting={owner,operationId,kind:'line',page:site.page,zone:site.zone,
      text,part,at:site.at,...(part.action==='thought'&&{studyEntryId:site.studyEntryId??null})};
    await enqueueWaiting(entry);
    if (!current()) throw changed();
    return {message:'Waiting to go out',detail:text,undo:async()=>{
      if (!current()) throw changed();
      await discardWaiting(owner,operationId,true);
    }};
  };
}

/** Replay the approved reading, never reread text against a new clock or
 * different names. A changed task is reviewed before any further write. */
export async function sendLine(command:LineWaiting,current:()=>boolean) {
  const {part,owner,operationId,at,studyEntryId,zone}=command;
  const active=()=>current()&&owner===outboxOwner();
  if (!active()) throw changed();
  if (!waits(part)||!Object.hasOwn(actions,part.action)||actions[part.action].offline!=='waits')
    return conflict('Look this over again.');
  if (part.action==='taskDone'||part.action==='taskMove') {
    const {getTaskApi}=await import('../data/tasks');
    if (!active()) throw changed();
    if (!part.values.task?.id) return conflict('Which task?');
    const task=await getTaskApi().getTask(part.values.task.id);
    if (!active()) throw changed();
    const decision=waitingTask(owner,command,task,Date.now());
    if (decision.kind==='matched') return;
    if (decision.kind!=='replay') return conflict(task?'This changed on another device.':'This is no longer here.');
  }
  try {
    await run(part,{zone,operationId,current:active,confirmed:true,online:true,waited:{at,studyEntryId},
      getLocation:()=>command.page,navigate:()=>{throw changed();}});
  } catch(error) {
    if (!active()) throw changed();
    if (error instanceof ActionStopped&&error.why!=='offline'&&error.why!=='busy') return conflict(error.says);
    throw error;
  }
}
