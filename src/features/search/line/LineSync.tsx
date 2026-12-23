import {useEffect,useSyncExternalStore} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {sendLine} from '../../../actions/offline';
import {subscribeDeviceSession} from '../../../data/deviceSession';
import {listWaiting,OUTBOX_CHANGED,outboxOwner,replayWaiting,watchWaitingOwner,type Waiting} from '../../../data/outbox';
import {useOnline} from '../../../ui/v7/savedCopy';
import {recentSession} from '../../../ui/v7/recentScope';
import {lineOn} from '../../../ui/line/flag';

const source='line-waiting';
const empty:Waiting[]=[];
const visibleOwner=()=>lineOn()?outboxOwner():null;
export function useWaitingLines(enabled=true) {
  const owner=useSyncExternalStore(subscribeDeviceSession,visibleOwner,()=>null);
  const session=recentSession();
  const list=useQuery({queryKey:[source,owner,session],networkMode:'always',gcTime:0,retry:false,
    enabled:enabled&&!!owner&&typeof indexedDB!=='undefined',
    queryFn:()=>owner?listWaiting(owner):Promise.resolve(empty)});
  return {owner:enabled?owner:null,rows:enabled&&owner?list.data??empty:empty};
}

/** One owner-bound listener for the shell. Reopen and reconnection are the
 * delivery triggers. A failed send pauses the queue until another trigger. */
export default function LineSync() {
  const client=useQueryClient();
  const owner=useSyncExternalStore(subscribeDeviceSession,visibleOwner,()=>null);
  const connected=useOnline();
  useEffect(()=>watchWaitingOwner(),[]);
  useEffect(()=>{
    const refresh=()=>void client.invalidateQueries({queryKey:[source]});
    window.addEventListener(OUTBOX_CHANGED,refresh);
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('lemma-line-waiting'):undefined;
    const notify=()=>channel?.postMessage('refresh');
    channel?.addEventListener('message',refresh);
    window.addEventListener(OUTBOX_CHANGED,notify);
    return ()=>{
      window.removeEventListener(OUTBOX_CHANGED,refresh);
      window.removeEventListener(OUTBOX_CHANGED,notify);
      channel?.close();
    };
  },[client]);
  useEffect(()=>{
    if (!connected||!owner||typeof indexedDB==='undefined') return;
    let mounted=true;
    const session=recentSession();
    const current=()=>mounted&&owner===visibleOwner()&&recentSession()===session;
    const run=async()=>{
      if (!current()) return;
      const sent=await replayWaiting(owner,sendLine);
      if (!sent||!current()) return;
      for (const name of [source,'home','tasks','calendar','study-entries','parked-thoughts','quick-captures'])
        void client.invalidateQueries({queryKey:[name]});
    };
    queueMicrotask(()=>void run().catch(()=>{}));
    const resume=()=>{if (document.visibilityState==='visible') void run().catch(()=>{});};
    document.addEventListener('visibilitychange',resume);
    return ()=>{mounted=false;document.removeEventListener('visibilitychange',resume);};
  },[client,owner,connected]);
  return null;
}
