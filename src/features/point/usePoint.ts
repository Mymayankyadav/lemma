import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {authGeneration,authOwner,onAccountChange} from '../../data/authBoundary';
import {getMode} from '../../data/mode';

const buttons=['today','tutor','life','web'];
type Point={id:string;button:string};
export function buttonIndex(value:unknown) {
  return typeof value==='string'?buttons.indexOf(value):-1;
}

export function usePoint() {
  const generation=useSyncExternalStore(onAccountChange,authGeneration);
  const [point,setPoint]=useState<Point & {generation:number}>();
  const confirm=useRef<(id:string)=>void>(()=>{});
  const current=point?.generation===generation?point:undefined;
  const target=buttonIndex(current?.button);
  useEffect(()=>{
    if (getMode()!=='live' || !authOwner()) return;
    let gone=false, busy=false, ignored:string|undefined;
    const read=async(seen?:string)=>{
      if (gone || !seen && (busy || document.hidden)) return;
      busy=true;
      try {
        const {liveClient}=await import('../../data/live/client');
        if (gone) return;
        const {data,error}=await liveClient().rpc('life_line_pointer',{p_seen:seen??null});
        if (gone || error || authGeneration()!==generation) return;
        const row=data?.[0];
        if (row?.id===ignored && ignored) return;
        setPoint(row && typeof row.id==='string' && buttonIndex(row.button)>=0?{...row,generation}:undefined);
      } catch { /* An unavailable pointer must never affect navigation. */ }
      finally { busy=false; }
    };
    const refresh=()=>void read();
    confirm.current=(id)=>{ignored=id;void read(id);};
    document.addEventListener('visibilitychange',refresh);
    const timer=setInterval(refresh,15_000);
    refresh();
    return ()=>{
      gone=true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
      confirm.current=()=>{};
    };
  },[generation]);
  return {target,acknowledge:(index:number)=>{
    if (!current || index!==target) return;
    setPoint(undefined);
    confirm.current(current.id);
  }};
}
