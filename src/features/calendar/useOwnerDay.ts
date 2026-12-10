import {useEffect,useReducer} from 'react';
import type {TaskRecord} from '../../data/tasks/contract';
import {calendarRange,dayKey} from './model';

/** Wake a mounted view at its next eligibility change, and after a suspended tab resumes. */
export function useClockRefresh(boundary:number|undefined,intervalMs?:number){
 const [revision,refresh]=useReducer(value=>value+1,0);
 useEffect(()=>{
  const visible=()=>{if(document.visibilityState==='visible')refresh();};
  window.addEventListener('focus',refresh);
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',visible);
  const interval=intervalMs===undefined?undefined:window.setInterval(refresh,intervalMs);
  return ()=>{
   window.removeEventListener('focus',refresh);
   window.removeEventListener('pageshow',refresh);
   document.removeEventListener('visibilitychange',visible);
   window.clearInterval(interval);
  };
 },[intervalMs]);
 useEffect(()=>{
  if(boundary===undefined)return;
  // Long-dated cards can exceed the browser's maximum timeout.
  const delay=Math.min(2_147_483_647,Math.max(0,boundary-Date.now()));
  const timer=window.setTimeout(refresh,delay);
  return ()=>window.clearTimeout(timer);
 },[boundary,revision]);
}

export function useOwnerDay(zone:string):string{
 const today=dayKey(new Date(),zone);
 useClockRefresh(Date.parse(calendarRange(today,zone).end));
 return today;
}

/** Timed tasks become overdue immediately after their instant; date-only work changes at local midnight. */
export function useOverdueClock(zone:string,tasks:readonly Pick<TaskRecord,'status'|'due'>[],intervalMs:number){
 const now=Date.now();
 let boundary=Date.parse(calendarRange(dayKey(new Date(now),zone),zone).end);
 for(const task of tasks){
  if(task.status==='completed'||task.status==='cancelled'||task.due.kind!=='instant')continue;
  const overdueAt=Date.parse(task.due.at)+1;
  if(overdueAt>now&&overdueAt<boundary)boundary=overdueAt;
 }
 useClockRefresh(boundary,intervalMs);
 return now;
}
