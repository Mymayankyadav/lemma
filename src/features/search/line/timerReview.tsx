import {done} from '../../../app/line/doneCard';
import {ownerZone} from '../../../lib/format';
import {keepLineTimers,replayLineTimers,type LineTimerOverlap} from '../../../platform/timer';
import {clock,dateOf} from '../../../ui/line/words';
import {recentSession} from '../../../ui/v7/recentScope';
import {getThoughtApi} from '../../../data/parked-thoughts';
import {isNative} from '../../../platform/native';

export const parkForTimer=(text:string,studyEntryId:string,operationId:string)=>
  getThoughtApi().createThought({text,studyEntryId,operationId});

export function askAboutTimers(review:LineTimerOverlap,open:(to:string)=>void) {
  const session=recentSession(),zone=ownerZone();
  const look=()=>{
    if (session!==recentSession()) return;
    open('/calendar?view=day&date='+dateOf(review.startedAt,zone)+'&logged='+encodeURIComponent(review.savedEntryId));
  };
  const active=done({
    title:'Two timers ran at '+clock(review.startedAt,{zone})+'. Keep both?',
    detail:<button type="button" className="ln-bar-change" onClick={()=>{active();look();}}>Look</button>,
    untilTouch:true,undoLabel:'Keep both',onUndo:()=>{
      if (session!==recentSession()) return;
      void keepLineTimers(review.operationId).catch(()=>{
        if(session===recentSession())done({title:'Look at the two timers again.',fault:true});
      });
    },
  });
}

export async function saveLocalTimers(open:(to:string)=>void,native?:Parameters<typeof replayLineTimers>[1]) {
  const session=recentSession();
  return replayLineTimers(review=>{if(session===recentSession())askAboutTimers(review,open);},native,parkForTimer);
}

// Only the phone replay path can acknowledge its pending timer actions. A
// browser-style drain there could delete the timer before those actions arrive.
export async function resumeSavedTimers(open:(to:string)=>void,current:()=>boolean){
  if(!current())return false;
  if(!isNative())return (await saveLocalTimers(open)).saved>0;
  const {replaySavedTimers}=await import('../../../platform/start');
  if(!current())return false;
  await replaySavedTimers();
  return current();
}
