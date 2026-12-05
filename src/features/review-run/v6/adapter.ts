// N83 mode-aware v6 run transport. Demo stays isolated from Supabase.
import {getMode} from '../../../data/mode';
import type {ReviewItem} from '../../../data/types';
import {startDurableRun,readDurableRun,resumeDurableRun,
 pauseDurableRun,unpauseDurableRun,advanceGradedRun,advanceStaleRun,undoLastGradedRun,
 type StartRunInput,type DurableRun} from './transport';
import {demoStart,demoRead,demoResume,demoGrade,demoSkip,
 demoPause,demoUnpause,demoUndoLast} from './demo';
import {getApi} from '../../../data';
export type {DurableRun};
export async function currentSettingsVersion():Promise<number>{
 if(getMode()==='demo')return 1;
 const c=(await import('../../../data/live/client')).liveClient();
 const result=await c.from('settings').select('version').maybeSingle();
 if(result.error||!result.data||!Number.isSafeInteger(result.data.version)||
  result.data.version<1)throw Error('Could not confirm current settings version');
 return result.data.version;
}
export async function cardVersion(id:string):Promise<number|null>{
 if(getMode()==='demo'){
  const card=await getApi().getExactReviewCard?.(id);
  return card?card.version??1:null;
 }
 const c=(await import('../../../data/live/client')).liveClient();
 const result=await c.from('cards').select('version').eq('id',id).maybeSingle();
 if(result.error)throw Error(result.error.message);
 return result.data?Number(result.data.version):null;
}
export function startRun(input:StartRunInput,selected:ReviewItem[]):Promise<DurableRun>{
 return getMode()==='demo'?Promise.resolve(demoStart(input,selected)):startDurableRun(input);
}
export function matchesRunItem(item:DurableRun['items'][number],card:ReviewItem):boolean{
 const version=card.version??(getMode()==='demo'?1:undefined);
 return item.cardId===card.cardId&&(version===undefined||version===item.expectedCardVersion);
}
/** Demo cards saved before scheduling revisions use the round's start time to detect a later grade. */
export async function readAdmittedCard(run:DurableRun,cardId:string):Promise<ReviewItem|null>{
 const card=await getApi().getExactReviewCard?.(cardId,getMode()==='demo'?{admittedAt:run.startedAt}:false);
 const item=run.items[run.position];
 return card&&item&&matchesRunItem(item,card)?card:null;
}
/** Start from a concrete saved card, never a path or the current queue's first card. */
export async function startExactCard(cardId:string):Promise<DurableRun>{
 if(!cardId)throw Error('Requested review card is unavailable');
 const selected:ReviewItem[]=[];
 if(getMode()==='demo'){
  const card=await getApi().getExactReviewCard?.(cardId,true);
  if(card?.cardId!==cardId)throw Error('Requested review card is unavailable');
  selected.push(card);
 }
 const run=await startRun({selectedDeckIds:[],filters:{cardId},cardBudget:1,minuteBudget:1,
  schedulerVersion:'fsrs-v6',settingsVersion:await currentSettingsVersion()},selected);
 if(run.targetCardId!==cardId||run.items.length!==1||run.items[0].cardId!==cardId)
  throw Error('Requested review card is unavailable');
 return run;
}
export function getRun(id:string):Promise<DurableRun|null>{
 return getMode()==='demo'?Promise.resolve(demoRead(id)):readDurableRun(id);
}
export function resumeRun():Promise<DurableRun|null>{
 return getMode()==='demo'?Promise.resolve(demoResume()):resumeDurableRun();
}
export function pauseRun(r:DurableRun):Promise<DurableRun>{
 return getMode()==='demo'?Promise.resolve(demoPause(r.id,r.version)):
  pauseDurableRun(r.id,r.version);
}
export function unpauseRun(r:DurableRun):Promise<DurableRun>{
 return getMode()==='demo'?Promise.resolve(demoUnpause(r.id,r.version)):
  unpauseDurableRun(r.id,r.version);
}
export function advanceGrade(r:DurableRun,itemId:string,reviewId:number):Promise<DurableRun>{
 return getMode()==='demo'?Promise.resolve(demoGrade(r.id,r.version,itemId,reviewId)):
  advanceGradedRun(r.id,r.version,itemId,reviewId);
}
export function advanceSkip(r:DurableRun,itemId:string,reason:string):Promise<DurableRun>{
 return getMode()==='demo'?Promise.resolve(demoSkip(r.id,r.version,itemId,reason)):
  advanceStaleRun(r.id,r.version,itemId,reason);
}
/** bug #1299: the last graded item of the run, if its answer can still be undone here. */
export function lastGraded(r:DurableRun):DurableRun['items'][number]|null{
 const item=r.items[r.position-1];
 return r.position>0&&item?.state==='graded'&&item.reviewId!==null?item:null;
}
/** Undo the run's last answer: live is one atomic RPC; demo undoes its review, then steps back. */
export async function undoLast(r:DurableRun):Promise<DurableRun>{
 const item=lastGraded(r);
 if(!item)throw new Error('No answer to undo');
 if(getMode()!=='demo')return undoLastGradedRun(r.id,r.version,item.id);
 await getApi().undoReview(item.reviewId!);
 return demoUndoLast(r.id,r.version,item.id,await cardVersion(item.cardId)??undefined);
}
