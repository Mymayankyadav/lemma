import {createElement} from 'react';
import {partMotion} from '../../../ui/line/motion';
import {actions,type Part} from '../../../actions';
import type {LineResult} from '../../../actions/run';
import {drafts} from '../../../actions/drafts';
import {openBar} from '../../../app/line/barText';
import {done} from '../../../app/line/doneCard';
import {isFlagOn} from '../../../flags';
import {recentSession} from '../../../ui/v7/recentScope';
import {isMoneyLocked} from '../../money/appLock';
import type {Preview} from './Reading';

export const moneyLocked=()=>!isFlagOn('money') || isMoneyLocked();

export async function keepHere(view:Preview,page:string,session:string,money:boolean,clear:()=>void) {
  const {line:text,source}=view.selected;
  const current=()=>session===recentSession() && !(money && moneyLocked());
  if (!current()) return;
  const id=crypto.randomUUID();
  await drafts.save({id,text,source,page,at:Date.now(),money,kept:true});
  if (!current()) return;
  if (!(await drafts.list(moneyLocked())).some(row=>row.id===id)) throw Error('Storage unavailable');
  if (!current()) return;
  clear();
  done({title:'Kept for later',detail:'Only on this phone',onUndo:()=>{
    if (!current()) return;
    void drafts.forget(id).then(()=>{ if (current()) openBar(text); },()=>{
      if (current()) done({title:'That didn’t go through',fault:true});
    });
  }});
}

function summary(part:Part,title:string) {
  if (part.action==='spend') return title.split(' for ')[0]+' '+(part.values.what??'');
  if (part.action==='timerStart') return title.toLocaleLowerCase();
  return title;
}

export function showReceipt(view:Preview,outcome:LineResult,session:string,openPage:(to:string)=>void) {
  const {done:results,undo}=outcome;
  const first=results[0];
  const parts=view.selected.parts.slice(0,results.length);
  if (!first || parts.every(part=>actions[part.action].class==='runs'&&actions[part.action].undo==='none')) return;
  const money=parts.some(part=>actions[part.action].area==='money'||part.action==='undoLast'&&part.values.change?.money);
  const active=()=>session===recentSession();
  if (!active() || money && moneyLocked()) return;
  const timed=results.filter(r=>r.undoUntil!==undefined).sort((a,b)=>a.undoUntil!-b.undoUntil!)[0];
  const item=timed ?? results.find(item=>!!item.open);
  const open=()=>{
    if (!active()) return;
    if (money && moneyLocked()) return openPage('/money');
    const area=actions[parts[0].action].area;
    if (item?.open) item.open();
    else openPage(area==='tasks'?'/tasks':area==='calendar'?'/calendar':area==='money'?'/money':'/');
  };
  const reverse=async(change:boolean)=>{
    if (!active() || !undo) return;
    if (timed?.undoUntil!==undefined && Date.now()>=timed.undoUntil) return open();
    try {
      await undo();
      if (!active()) return;
      if (change && !(money && moneyLocked())) openBar(view.selected.line);
      else done({title:createElement('span',{className:'ln-reading-undone',
        style:{animation:partMotion('bar.undo','ln-reading-undo')}},'Taken back')});
    } catch {
      if (active()) done({title:'This changed in the meantime. Look at it?',undoLabel:'Open',onUndo:open});
    }
  };
  const single=results.length===1;
  const words=view.rows.find(row=>!row.omitted);
  const title=single?first.title:results.length+' things done';
  const detail=single?words?.cardDetail ?? first.detail:results.map((r,i)=>summary(parts[i],r.title)).join(', ');
  const dismiss:()=>void=done({title,detail,undoUntil:timed?.undoUntil,onOpen:open,
    onUndo:undo?()=>void reverse(false):undefined,
    onChange:undo && !outcome.stopped?()=>void reverse(true):undefined,
    onGone:()=>window.removeEventListener('lemma:locked',dismiss)});
  if (money) window.addEventListener('lemma:locked',dismiss,{once:true});
}
