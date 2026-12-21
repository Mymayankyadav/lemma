import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {FirstUseHint} from '../../../ui/v7/FirstUseHint';
import {Dock} from '../../../ui/v7/Dock';
import {AnimatePresence,motion,useIsPresent,type HTMLMotionProps} from 'motion/react';
import {useBaseSurfaceMotion,useSurfaceBeta} from '../../../app/surfaceBeta';
import {useSignatureElement} from '../../../app/v7/signatureTransition';
import {useStudyUi} from '../../../data/StudyUiRelease';
// PLAN §6.4 B: the v7 review round. The durable-run engine is the N83 one used by v6:
// a grade's committed reviewId is stored BEFORE any advance, so a retry never records it twice.
import {GradeGlyph,type GradeKey} from '../../../ui/v7/grades';
import {fromEdge} from '../../../ui/v7/edges';
import {haptic} from '../../../ui/v7/haptics';
import {useToast} from '../../../ui/Toast';
import {memo,useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type PointerEvent as ReactPointerEvent} from 'react';
import {useLocation,useNavigate,useSearchParams} from 'react-router';
import {Undo2,X} from 'lucide-react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {getApi} from '../../../data';
import {authGeneration,authOwner,onAccountChange} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {openStudyTarget,skipChangedStudyItem,targetFromLink} from './scopedRound';
import {saveGrade,savedGrade,type GradeIntent} from './gradeIntent';
import {confirmGradeFlight} from './gradeFlight';
import {useHome,useRecordReview,useSettings} from '../../../data/hooks';
import type {CardDetail,Confidence,Rating,RecordReviewInput,ReviewItem} from '../../../data/types';
import {preview,scheduleConfig} from '../../../lib/fsrs';
import {prepareAnswer} from '../answer';
import {beginGradeFlight,pendingGradeFlight,trackRunMutation,waitForRunMutations} from '../inFlightGrade';
import {formatInterval} from '../../../lib/format';
import {noteKindText} from '../../../lib/labels';
import {MathText} from '../../../ui/MathText';
import {Button} from '../../../ui/v7/components';
import {isFlagOn} from '../../../flags';
import {SubjectMark,subjectClass} from '../../../ui/v7/Subject';
import {v12On} from '../../../ui/v12/flag';
import {BarSlot, V12Bar} from '../../../ui/v12/AppBar';
import {ImmersiveHeader} from '../../../app/v7/PageHeaders';
import {Margin} from '../../../app/v7/Margin';
import {ScratchPad} from './ScratchPad';
import {kitSubject} from '../../atlas/v7/model';
import {advanceGrade,advanceSkip,cardVersion,getRun,lastGraded,pauseRun,resumeRun,undoLast,unpauseRun,type DurableRun} from '../v6/adapter';
import {clearPendingGrade,pendingGrade,writePendingGrade,type PendingGrade} from '../v6/pending';
import './review.css';
import {Loader} from '../../../ui/v7/Loader';
import {playSound,soundsOn} from '../../../ui/v7/sounds';
import {useMotionReduced} from '../../../ui/v7/effects';
import {distances,durations,easings} from '../../../ui/v7/motion';

export const gradeNames=['Again','Hard','Good','Easy'] as const;
const ReviewMath=memo(MathText);
/** Swipe: right is Good, left is Again, up is Easy (PLAN §6.4 B). */
export function swipeGrade(dx:number,dy:number,threshold=96):Rating|null{
 if(-dy>threshold&&Math.abs(dy)>Math.abs(dx))return 4;
 if(dx>threshold)return 3;
 if(dx<-threshold)return 1;
 return null;
}
type SwipeOffset={dx:number;dy:number};
type CommittedSwipe=SwipeOffset&{speed:number};
type AnswerIdentity={link:string;repair:boolean;atomic:boolean;generation:number;runId?:string;version?:number;itemId?:string};
type FailedGrade={answer:AnswerIdentity;rating:Rating;message:string;input?:RecordReviewInput};
export function gradeDirection(rating:Rating):SwipeOffset{
 return rating===1?{dx:-1,dy:0}:rating===2?{dx:0,dy:1}:rating===3?{dx:1,dy:0}:{dx:0,dy:-1};
}
function dragTransform({dx,dy}:SwipeOffset){
 return `translate(${dx}px,${Math.min(0,dy)}px) rotate(${Math.max(-6,Math.min(6,dx/24))}deg)`;
}
export function swipeExit(offset:SwipeOffset,rating:Rating,extent:number):SwipeOffset{
 const direction=gradeDirection(rating);
 return {dx:offset.dx+direction.dx*extent,dy:Math.min(0,offset.dy)+direction.dy*extent};
}
const shifted=(direction:SwipeOffset,distance:number)=>`translate(${direction.dx*distance}px,${direction.dy*distance}px)`;
const gradesKey=(runId:string)=>'lemma.v7.review-grades.'+runId;
function readGrades(runId:string):Record<string,Rating>{try{return JSON.parse(sessionStorage.getItem(gradesKey(runId))??'{}') as Record<string,Rating>;}catch{return {};}}
function writeGrades(runId:string,grades:Record<string,Rating>){try{sessionStorage.setItem(gradesKey(runId),JSON.stringify(grades));}catch{/* colour memory only */}}

function ReviewCard({softExit,signature,...props}:HTMLMotionProps<'article'>&{softExit:boolean;signature?:string}){
 const present=useIsPresent();
 return <motion.article {...props} inert={!present} aria-hidden={!present||undefined} data-exiting={!present||undefined}
  data-v7-signature={present?signature:undefined}
  exit={softExit?{opacity:0,transition:{duration:durations.reduced,ease:easings.standard}}:undefined}/>;
}

export default function ReviewRoundV7(){
 const uiBeta=useSurfaceBeta();
 const signature=useSignatureElement('review'),queries=useQueryClient();
 const location=useLocation(),studyRepair=useStudyUi();
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 const previewNumber=(location.state as {reviewPreviewCardNo?:number}|null)?.reviewPreviewCardNo;
 const preview=uiBeta&&Number.isSafeInteger(previewNumber)?queries.getQueryData<CardDetail>(['card',previewNumber]):undefined;
 if(signature&&preview)return <ReviewOpeningCard detail={preview} signature={signature}/>;
 // A newly opened run can accept actions while the previous visit's receipts settle.
 return <ActiveReviewRound key={`${location.key}:${generation}:${studyRepair}`} signature={signature} openingCard={preview}
  studyRepair={studyRepair} generation={generation}/>;
}

function ReviewOpeningCard({detail,signature}:{detail:CardDetail;signature?:string}){
 const {note,cards}=detail,front=note.type==='reverse'&&cards[0]?.ord===2?note.back:note.front;
 return <main id="main-content" className="v7-review" aria-label="Review round" data-spread={isFlagOn('v7Spread')?'':undefined}>
  <h1 className="v7-sr-only">Review round</h1><p role="status" className="v7-sr-only">Restoring your review…</p>
  <div className="v7-review-stage" aria-hidden="true">
   <article className="v7-review-card" data-v7-signature={signature}>
    <div className="v7-review-card-meta"><p className="v7-eyebrow">{noteKindText(note.kind)}</p></div>
    <div className="v7-review-front"><ReviewMath source={front} variant="card"/></div>
   </article>
  </div>
 </main>;
}

function ActiveReviewRound({signature,openingCard,studyRepair,generation}:{
 signature?:string;openingCard?:CardDetail;studyRepair:boolean;generation:number;
}){
 const uiBeta=useSurfaceBeta();
 const reviewMotion=useBaseSurfaceMotion();
 const foundations=uiBeta;
 const notify=useToast();
 const navigate=useNavigate(),[search]=useSearchParams(),queries=useQueryClient(),home=useHome();
 const settings=useSettings(),record=useRecordReview();
 const [run,setRun]=useState<DurableRun|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const [failedGrade,setFailedGrade]=useState<FailedGrade|null>(null);
 const [message,setMessage]=useState<string|null>(null),[revealed,setRevealed]=useState(false),[confidence,setConfidence]=useState<Confidence>(null);
 const [startTime,setStartTime]=useState(Date.now()),[pending,setPending]=useState<PendingGrade|null>(null);
 const [grades,setGrades]=useState<Record<string,Rating>>({});
 const items=run?.items;
 const progressMarks=useMemo(()=>items?.map(entry=><li key={entry.id}
  data-grade={grades[entry.id]?gradeNames[grades[entry.id]-1].toLowerCase():entry.state==='graded'?'answered':entry.state==='stale'?'stale':undefined}/>),[grades,items]);
 const [redo,setRedo]=useState<{runId:string;version:number;itemId:string;rating:Rating}|null>(null);
 const [drag,setDrag]=useState<SwipeOffset|null>(null),[tracking,setTracking]=useState(false);
 const dragStart=useRef<{x:number;y:number;id:number;lastX:number;lastY:number;at:number;velocity:SwipeOffset}|null>(null);
 const gradeLock=useRef(false),cardNode=useRef<HTMLElement>(null),answerHeading=useId();
 const attachCard=useCallback((node:HTMLElement|null)=>{
  if(!node)return;
  cardNode.current=node;
  return ()=>{if(cardNode.current===node)cardNode.current=null;};
 },[]);
 const incoming=useRef<{itemId:string;from?:SwipeOffset}|null>(null);
 const reduced=useMotionReduced();
 const pendingRef=useRef<{itemId:string;rating:Rating;swipe?:CommittedSwipe}|null>(null);
 const queuedUndo=useRef<{runId:string;itemId:string}|null>(null);
 const pendingCard=useRef<{itemId:string;card:ReviewItem}|null>(null);
 const alive=useRef(true);
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
 const runId=search.get('run'),link=search.toString(),repair=studyRepair;
 const reducedPanel=foundations&&reduced?'':undefined;
 const signedIn=authOwner();
 const mode=getMode(),atomic=studyRepair&&mode==='live';
 const [frozen,setFrozen]=useState<GradeIntent|null>(null),[changedItem,setChangedItem]=useState<string|null>(null);
 const item=run?.items[run.position];
 const answer=useMemo<AnswerIdentity>(()=>({link,repair,atomic,generation,runId:run?.id,version:run?.version,itemId:item?.id}),
  [link,repair,atomic,generation,run?.id,run?.version,item?.id]);
 const currentAnswer=useRef<AnswerIdentity|null>(null);
 useLayoutEffect(()=>{
  currentAnswer.current=answer;
  return ()=>{currentAnswer.current=null;};
 },[answer]);
 const sameAccount=()=>authGeneration()===generation;
 const isCurrentAnswer=()=>currentAnswer.current===answer&&sameAccount();
 const failed=failedGrade?.answer===answer?failedGrade:null;
 // The run already admitted this item. Its faces are independent of today's queue.
 const checkAvailability=mode==='live'&&(atomic||!!run?.target);
 const lookup=useQuery({queryKey:['review-exact-card',mode,generation,run?.id,run?.version,item?.id,item?.cardId,checkAvailability],enabled:!!item,
  queryFn:async()=>{
   if(!run||!item||!sameAccount()||(run.targetCardId!==undefined&&run.targetCardId!==item.cardId))return null;
   if(checkAvailability){
    const {liveClient}=await import('../../../data/live/client');
    if(!sameAccount())return null;
    const {data,error}=await liveClient().rpc('study_run_item_available',{p_run:run.id,p_item:item.id,p_card:item.cardId});
    if(error)throw Error(error.message);
    if(!data||!sameAccount())return null;
   }
   const found=await getApi().getExactReviewCard?.(item.cardId);
   return sameAccount()&&found?.cardId===item.cardId?found:null;
  }});
 const lookedUp=lookup.data;
 const card=pendingCard.current?.itemId===item?.id?pendingCard.current?.card??lookedUp:lookedUp;
 const faces=card?.type==='reverse'&&card.ord===2?{front:card.back,back:card.front}:{front:card?.front??'',back:card?.back??''};
 const choices=useMemo(()=>{if(!settings.data||!card)return null;try{return preview(card.state,Date.now(),scheduleConfig(settings.data));}catch{return null;}},[settings.data,card]);
 useEffect(()=>{
  let cancelled=false;pendingCard.current=null;queuedUndo.current=null;setFailedGrade(null);setLoading(true);setRun(null);setFrozen(null);setPending(null);setMessage(null);
  void (async()=>{
   const beforeRead=async(id:string)=>{
    await waitForRunMutations(generation,id);
    if(cancelled||!sameAccount())throw Error('The opened review changed.');
   };
   const parameters=new URLSearchParams(link);
   // A scoped URL must never fall through to a different active round while its
   // release check is pending, unavailable, or switched off for this owner.
   if(!repair&&(parameters.has('target')||parameters.has('id')||parameters.has('concept'))){
    setMessage('This review selection is not available yet. Reconnect and try again.');return;
   }
   const target=repair?await targetFromLink(parameters):null;
   if(cancelled||!sameAccount())return;
   // Live run headers and items are separate reads. Wait before either read (or
   // an implicit unpause) can straddle the original visit's atomic confirmation.
   const requestedRun=target?.kind==='round'?target.id:runId;
   if(requestedRun)await beforeRead(requestedRun);
   let loaded=target?await openStudyTarget(target):runId?await getRun(runId):await resumeRun(beforeRead);
   if(cancelled||authGeneration()!==generation)return;
   if(!loaded){setMessage(target?'There are no eligible cards in this review selection.':null);return;}
   const saving=pendingGradeFlight(generation,loaded.id);
   if(saving){
    await beforeRead(loaded.id);
    loaded=await getRun(loaded.id);
    if(cancelled||!sameAccount())return;
    if(!loaded)throw Error('This review round was not found.');
   }
   if(target&&target.kind!=='round'){
    navigate('/review/run?run='+encodeURIComponent(loaded.id),{replace:true});return;
   }
   setGrades(readGrades(loaded.id));setRun(loaded);
   const intent=getMode()==='live'&&signedIn?savedGrade(signedIn,loaded.id):null;
   if(intent){
    setFrozen(intent);
    if(!atomic){setMessage('Reconnect to confirm your saved grade.');return;}
    try{
     const confirmed=await confirmGradeFlight(generation,intent);
     if(!sameAccount())return;
     if(confirmed.applied){
      const recorded={...readGrades(loaded.id),[intent.itemId]:intent.rating};
      writeGrades(loaded.id,recorded);
      if(!cancelled)setGrades(recorded);
      void queries.invalidateQueries();
     }
     if(!cancelled){
      setFrozen(null);setRun(confirmed.run);
      if(!confirmed.applied){setChangedItem(intent.itemId);setMessage('The round changed. Your saved selection did not add a grade.');}
     }
    }catch{if(!cancelled)setMessage('The grade could not be confirmed. Retry to recover this answer.');}
    return;
   }
   const receipt=pendingGrade(loaded.id);
   if(receipt){
    const current=loaded.items[loaded.position];
    if(current?.id===receipt.itemId){
     setPending(receipt);
     try{
      const source=loaded;
      const next=await trackRunMutation(generation,source.id,()=>advanceGrade(source,current.id,receipt.reviewId));
      if(authGeneration()===generation)clearPendingGrade(receipt);
      if(!cancelled){setPending(null);setRun(next);}return;
     }
     catch{if(!cancelled)setMessage('The grade was saved. Retry advancing; do not grade again.');}
    }else if(authGeneration()===generation)clearPendingGrade(receipt);
   }
   if(!cancelled)setRun(loaded);
  })().catch(error=>{if(!cancelled)setMessage(error instanceof Error?error.message:'Could not restore review');}).finally(()=>{if(!cancelled)setLoading(false);});
  return ()=>{cancelled=true;};
 },[runId,link,repair,atomic,signedIn,generation,queries,navigate]);
 useEffect(()=>{setRevealed(false);setConfidence(null);setStartTime(Date.now());setDrag(null);},[run?.id,run?.position]);
 useLayoutEffect(()=>{
  if(revealed)cardNode.current?.querySelector<HTMLElement>('.v7-review-back')?.focus({preventScroll:true});
 },[revealed]);
 useLayoutEffect(()=>{
  const next=incoming.current,node=cardNode.current;
  if(!node||!next||next.itemId!==item?.id||!card)return;
  incoming.current=null;
  node.querySelector<HTMLElement>('.v7-review-front')?.focus({preventScroll:true});
  if(!reviewMotion||typeof node.animate!=='function')return;
  const entry=reduced?undefined:next.from?shifted(next.from,distances.rise):`translateY(${foundations?distances.rise:distances.riseSmall}px)`;
  node.animate([{opacity:0,transform:entry},{opacity:1,transform:reduced?undefined:'none'}],{
   duration:1000*(reduced?durations.reduced:foundations?durations.layout:durations.quick),easing:`cubic-bezier(${easings.enter.join(',')})`,
  });
 },[item?.id,run?.version,card,reduced,reviewMotion,foundations]);
 const showRun=(result:DurableRun,from?:SwipeOffset,returning=false)=>{
  if(!alive.current)return;
  const next=result.items[result.position];
  if(next&&(returning||next.id!==item?.id)){
   incoming.current={itemId:next.id,from};
   setRevealed(false);setConfidence(null);setStartTime(Date.now());
  }
  pendingCard.current=null;setFailedGrade(null);setDrag(null);setRun(result);
  if(result.progress.done)navigate('/review/done?run='+encodeURIComponent(result.id));
 };
 async function done(result:DurableRun,isCurrent:()=>boolean){
  if(!isCurrent())return;
  const motion=pendingRef.current,node=cardNode.current;
  let exit:Animation|undefined;
  if(reviewMotion&&!reduced&&!queuedUndo.current&&motion&&motion.itemId===item?.id&&node&&typeof node.animate==='function'){
   // Keyboard and button grades use a fixed nudge without measuring the card.
   const extent=motion.swipe?Math.max(node.offsetWidth,node.offsetHeight)+24:0;
   const from=motion.swipe?dragTransform(motion.swipe):'none';
   const to=motion.swipe?dragTransform(swipeExit(motion.swipe,motion.rating,extent)):shifted(gradeDirection(motion.rating),distances.rise);
   const duration=1000*(motion.swipe||foundations?durations.baseExit:durations.quickExit);
   const initialSlope=motion.swipe?Math.max(.35,Math.min(3,motion.swipe.speed*duration/extent)):0;
   const curve=motion.swipe?[.2,.2*initialSlope,.38,1]:easings.exit;
   exit=node.animate([
    {opacity:1,transform:from},{opacity:0,transform:to},
   ],{duration,easing:`cubic-bezier(${curve.join(',')})`,fill:'forwards'});
   await exit.finished.catch(()=>undefined);
  }
  if(!isCurrent()){exit?.cancel();return;}
  const request=queuedUndo.current;
  queuedUndo.current=null;
  if(alive.current&&request?.runId===result.id&&request.itemId===lastGraded(result)?.id){
   exit?.cancel();
   try{
    const restored=await undoGrade(result,request.itemId,motion?.rating,isCurrent);
    if(isCurrent())showRun(restored,motion?gradeDirection(motion.rating):undefined,true);
    return;
   }catch(error){if(isCurrent())setMessage(error instanceof Error?error.message:'Could not undo the last answer');}
  }
  if(isCurrent())showRun(result);
 }
 async function recover(intent:GradeIntent){
  const saved=await confirmGradeFlight(generation,intent);
  if(authOwner()!==intent.ownerId||!sameAccount())return;
  if(isCurrentAnswer())setFrozen(null);
  if(saved.applied){
   const nextGrades={...readGrades(intent.runId),[intent.itemId]:intent.rating};
   if(isCurrentAnswer())setGrades(nextGrades);
   writeGrades(intent.runId,nextGrades);
   void queries.invalidateQueries();
  }else if(isCurrentAnswer()){setChangedItem(intent.itemId);setMessage('The round changed. Your saved selection did not add a grade.');}
  await done(saved.run,isCurrentAnswer);
 }
 async function retryGrade(){
  if(!frozen||gradeLock.current||busy||!atomic)return;
  gradeLock.current=true;setBusy(true);setMessage(null);
  pendingRef.current={itemId:frozen.itemId,rating:frozen.rating};
  try{await recover(frozen);}
  catch{if(isCurrentAnswer())setMessage('The grade could not be confirmed. Retry to recover this answer.');}
  finally{gradeLock.current=false;pendingRef.current=null;queuedUndo.current=null;setBusy(false);}
 }
 async function grade(rating:Rating,{swipe,redo=false,retry}:{swipe?:CommittedSwipe;redo?:boolean;retry?:RecordReviewInput}={}){
  if((!revealed&&!redo)||!run||!item||!card||!choices||!settings.data||busy||gradeLock.current||pending||frozen||!isCurrentAnswer())return;
  // Atomic submissions, retries and restored intents share the confirmation's
  // reservation; non-atomic writes hold theirs through receipt advancement.
  const finishFlight=atomic?null:beginGradeFlight({account:generation,runId:run.id,itemId:item.id,version:run.version});
  if(!atomic&&!finishFlight)return;
  gradeLock.current=true;pendingRef.current={itemId:item.id,rating,swipe};pendingCard.current={itemId:item.id,card};
  if(swipe)setDrag(swipe);
  setBusy(true);setMessage(null);setFailedGrade(null);
  // N131 · A5: the pencil tick, when Sounds is on (it plays on the tap, before saving, so it is felt as the mark).
  void playSound('tick',soundsOn(settings.data.ui));
  // AW6: Good, Hard or Easy is one click, Again two light ticks.
  haptic(rating===1?'gradeAgain':'grade');
  let receipt:PendingGrade|undefined;
  let input=retry;
  try{
   if(getMode()==='live'&&run.target&&!atomic){
    setMessage('Reconnect to confirm review is available.');return;
   }
   input??=prepareAnswer(card,settings.data,{rating,confidence,startTime,expectedVersion:item.expectedCardVersion}).input;
   if(atomic){
    let intent:GradeIntent;
    try{intent=saveGrade(run,input);}
    catch{setMessage('This device could not keep a recoverable grade. Try again after reloading.');return;}
    setFrozen(intent);
    try{await recover(intent);}
    catch{if(isCurrentAnswer())setMessage('The grade could not be confirmed. Retry to recover this answer.');}
    return;
   }
   const currentVersion=await cardVersion(item.cardId);
   if(!isCurrentAnswer())return;
   if(currentVersion!==null&&currentVersion!==item.expectedCardVersion){
    await done(await advanceSkip(run,item.id,'Card changed after run started'),isCurrentAnswer);
    if(isCurrentAnswer())setMessage('Changed card skipped; no duplicate grade recorded.');
    return;
   }
   const reviewed=await record.mutateAsync(input);
   if(!sameAccount())return;
   // A save that completed after navigation still advances its original round.
   // Only the screen that started it can update the visible answer and retry state.
   receipt={runId:run.id,itemId:item.id,reviewId:reviewed.reviewId};
   if(isCurrentAnswer())setPending(receipt);
   writePendingGrade(receipt);
   const nextGrades={...readGrades(run.id),[item.id]:rating};
   if(isCurrentAnswer())setGrades(nextGrades);
   writeGrades(run.id,nextGrades);
   const advanced=await advanceGrade(run,item.id,reviewed.reviewId);
   if(sameAccount())clearPendingGrade(receipt);
   if(isCurrentAnswer())setPending(null);
   await done(advanced,isCurrentAnswer);
  }catch(error){
   if(!isCurrentAnswer())return;
   const reason=error instanceof Error?error.message:'Review could not be saved';
   if(receipt)setMessage(reason);
   else setFailedGrade({answer,rating,message:reason,input});
  }
  finally{finishFlight?.();gradeLock.current=false;pendingRef.current=null;queuedUndo.current=null;setDrag(null);setBusy(false);}
 }
 function retrySavingAnswer(){
  if(failed&&revealed&&isCurrentAnswer())void grade(failed.rating,{retry:failed.input});
 }
 async function retryAdvance(){
  if(!run||!item||pending?.runId!==run.id||pending.itemId!==item.id||busy||gradeLock.current||!isCurrentAnswer())return;
  gradeLock.current=true;setBusy(true);setMessage(null);
  const rating=grades[item.id];if(rating)pendingRef.current={itemId:item.id,rating};
  try{
   const result=await trackRunMutation(generation,run.id,()=>advanceGrade(run,item.id,pending.reviewId));
   if(sameAccount())clearPendingGrade(pending);
   if(isCurrentAnswer())setPending(null);
   await done(result,isCurrentAnswer);
  }
  catch(error){if(isCurrentAnswer())setMessage(error instanceof Error?error.message:'Could not advance saved grade');}
  finally{gradeLock.current=false;pendingRef.current=null;queuedUndo.current=null;setBusy(false);}
 }
 async function undoGrade(source:DurableRun,itemId:string,rating:Rating|undefined,isCurrent:()=>boolean){
  const result=await trackRunMutation(generation,source.id,()=>undoLast(source));
  if(!sameAccount())return result;
  const nextGrades=readGrades(source.id);
  delete nextGrades[itemId];writeGrades(source.id,nextGrades);
  void queries.invalidateQueries();
  if(!isCurrent())return result;
  setGrades(nextGrades);
  notify('Answer undone',{action:rating?{label:'Redo',onClick:()=>setRedo({runId:result.id,version:result.version,itemId,rating})}:undefined});
  return result;
 }
 async function undo(){
  if(!run||!isCurrentAnswer())return;
  const attempt=pendingRef.current;
  if(gradeLock.current&&attempt&&attempt.itemId===item?.id){queuedUndo.current={runId:run.id,itemId:attempt.itemId};return;}
  const graded=lastGraded(run);
  if(busy||gradeLock.current||pending||frozen||!graded)return;
  gradeLock.current=true;setBusy(true);setMessage(null);
  try{
   const rating=grades[graded.id],result=await undoGrade(run,graded.id,rating,isCurrentAnswer);
   if(isCurrentAnswer())showRun(result,rating?gradeDirection(rating):undefined);
  }catch(error){if(isCurrentAnswer())setMessage(error instanceof Error?error.message:'Could not undo the last answer');}
  finally{gradeLock.current=false;setBusy(false);}
 }
 async function skip(){
  if(!run||!item||busy||pending||frozen)return;setBusy(true);setMessage(null);
  try{
   const updated=await trackRunMutation(generation,run.id,()=>atomic?skipChangedStudyItem(run,item.id):advanceSkip(run,item.id,'Card missing or changed since run snapshot'));
   if(isCurrentAnswer())setMessage('Stale card skipped.');
   await done(updated,isCurrentAnswer);
  }
  catch(error){if(isCurrentAnswer())setMessage(error instanceof Error?error.message:'Could not skip stale card');}
  finally{setBusy(false);}
 }
 async function resume(){
  if(!run||busy)return;
  setBusy(true);
  try{
   const resumed=await trackRunMutation(generation,run.id,()=>unpauseRun(run));
   if(isCurrentAnswer())setRun(resumed);
  }catch(error){if(isCurrentAnswer())setMessage(String(error));}
  finally{setBusy(false);}
 }
 async function leave(){
  if(!run||busy||frozen){navigate('/review');return;}
  setBusy(true);
  try{if(run.status==='running')await trackRunMutation(generation,run.id,()=>pauseRun(run));if(isCurrentAnswer())navigate('/review');}
  catch(error){if(isCurrentAnswer())setMessage(error instanceof Error?error.message:'Could not save the run position');}
  finally{setBusy(false);}
 }
 // Keyboard: Space reveals, 1–4 grade, U undoes.
 // AW6: revealing the answer is one soft tick.
 const reveal=()=>{if(!revealed)haptic('reveal');setRevealed(true);};
 useEffect(()=>{
  if(!redo||!run||busy||pending||frozen)return;
  if(redo.runId!==run.id||redo.version!==run.version||redo.itemId!==item?.id){setRedo(null);return;}
  if(!card||!choices)return;
  setRedo(null);
  void grade(redo.rating,{redo:true});
 },[redo,run,item,card,choices,busy,pending,frozen]);
 const keys=useRef({revealed,grade,undo,reveal});keys.current={revealed,grade,undo,reveal};
 useEffect(()=>{
  const handler=(event:KeyboardEvent)=>{
   const target=event.target as HTMLElement|null;
   if(event.repeat||event.metaKey||event.ctrlKey||event.altKey||target?.closest('input,textarea,select,[contenteditable],dialog'))return;
   if(event.key===' '&&!keys.current.revealed&&!target?.closest('button,a[href],[tabindex="0"]')){event.preventDefault();keys.current.reveal();}
   else if(/^[1-4]$/.test(event.key)&&keys.current.revealed){event.preventDefault();void keys.current.grade(Number(event.key) as Rating);}
   else if(event.key==='u'||event.key==='U'){void keys.current.undo();}
  };
  window.addEventListener('keydown',handler);return ()=>window.removeEventListener('keydown',handler);
 },[]);
 // N132: a mouse swipe that starts on text the previous swipe selected would drag that text (the browser's own drag and
 // drop cancels the gesture), so the card never graded. Clear the selection when a swipe starts and after one is read.
 const clearSelection=()=>{try{window.getSelection()?.removeAllRanges();}catch{/* no selection API */}};
 const down=(event:ReactPointerEvent<HTMLElement>)=>{
  if(busy||gradeLock.current||pending||frozen||!event.isPrimary||event.button!==0||(event.target as Element).closest('a,button')||fromEdge(event.clientX))return;
  if(event.pointerType==='mouse')clearSelection();
  dragStart.current={x:event.clientX,y:event.clientY,id:event.pointerId,lastX:event.clientX,lastY:event.clientY,at:event.timeStamp,velocity:{dx:0,dy:0}};setTracking(true);
  event.currentTarget.setPointerCapture?.(event.pointerId);
 };
 const move=(event:ReactPointerEvent<HTMLElement>)=>{
  const start=dragStart.current;
  if(start?.id!==event.pointerId)return;
  const elapsed=Math.max(1,event.timeStamp-start.at);
  start.velocity={dx:(event.clientX-start.lastX)/elapsed,dy:(event.clientY-start.lastY)/elapsed};
  start.lastX=event.clientX;start.lastY=event.clientY;start.at=event.timeStamp;
  setDrag({dx:event.clientX-start.x,dy:event.clientY-start.y});
 };
 const up=(event:ReactPointerEvent<HTMLElement>)=>{
  const start=dragStart.current;if(start?.id!==event.pointerId)return;
  dragStart.current=null;setTracking(false);
  const offset={dx:event.clientX-start.x,dy:event.clientY-start.y},rating=swipeGrade(offset.dx,offset.dy);
  if(!rating){setDrag(null);return;}
  clearSelection();
  if(!revealed){setDrag(null);reveal();return;}
  if(!choices||gradeLock.current){setDrag(null);return;}
  const direction=gradeDirection(rating);
  const speed=event.timeStamp-start.at<80?Math.max(0,direction.dx*start.velocity.dx+direction.dy*start.velocity.dy):0;
  void grade(rating,{swipe:{...offset,speed}});
 };
 const swiping=drag&&revealed?swipeGrade(drag.dx,drag.dy,48):null;
 const project=home.data?.projects.find(entry=>entry.slug===card?.projectSlug),subject=kitSubject(project?.subject.name??'');
 if(openingCard&&(loading||run&&item&&!card&&lookup.isPending))return <ReviewOpeningCard detail={openingCard} signature={signature}/>;
 if(loading)return <main id="main-content" className="v7-review" aria-label="Review round"><h1 className="v7-sr-only">Review round</h1><Loader className="v7-review-state" label="Restoring your review…"/></main>;
 if(!run)return <main id="main-content" className="v7-review" aria-label="Review round">
  <ImmersiveHeader leave={<button type="button" className="v7-icon-button" aria-label="Leave" onClick={()=>navigate('/review')}><X aria-hidden="true"/></button>} center={<span className="v7-meta">Review</span>}/>
  <div className="v7-review-state"><h1 className="v7-hub-title">No review in progress</h1>
   {message?<p role="alert">{message}</p>:<p className="v7-meta">Start a review to work through today's cards.</p>}
   <Button variant="primary" onClick={()=>navigate('/review')}>Start review</Button></div>
 </main>;
 const total=Math.max(1,run.progress.total),shown=Math.min(run.progress.total,run.progress.position+1);
 const unavailable=(!card&&!lookup.isPending&&!pending&&!frozen)||changedItem===item?.id;
 const savingGrade=busy&&pendingRef.current?.itemId===item?.id?pendingRef.current:null;
 const canQueueUndo=!!savingGrade;
 return <main id="main-content" className="v7-review" aria-label="Review round" data-revealed={revealed?'true':'false'} data-review-motion={reviewMotion||undefined} data-spread={isFlagOn('v7Spread')?'':undefined}>
  {/* V12 (frames review-run, review-round, review-answer): "Review round" over the count, Close and Undo. */}
  {v12On()?<V12Bar tier="focus" titleAs="p" title="Review round"
   sub={<span className="v7-review-count" role="progressbar" aria-label="Review progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={run.progress.position}>{shown} of {run.progress.total}</span>}
   leading={<BarSlot icon="close" label="Close" onClick={()=>{void leave();}}/>}
   actions={[{label:'Undo last answer',icon:'undo',onClick:()=>{void undo();},disabled:!canQueueUndo&&(busy||!!pending||!!frozen||!lastGraded(run))}]}/>
  :<ImmersiveHeader leave={<button type="button" className="v7-icon-button" aria-label="Leave" onClick={()=>{void leave();}}><X aria-hidden="true"/></button>}
   center={<p className="v7-review-count" role="progressbar" aria-label="Review progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={run.progress.position}>{shown} of {run.progress.total}</p>}
   more={<button type="button" className="v7-icon-button" aria-label="Undo last answer" title="Undo last answer (U)" disabled={!canQueueUndo&&(busy||!!pending||!!frozen||!lastGraded(run))} onClick={()=>{void undo();}}><Undo2 aria-hidden="true"/></button>}/>}
  <ol className="v7-review-progress" aria-hidden="true">{progressMarks}</ol>
  <h1 className={run.scopeLabel?'v7-review-message':'v7-sr-only'}>{run.scopeLabel||'Review round'}</h1>
  {(message||failed)&&<p role="alert" className="v7-review-message">{message??failed?.message}</p>}
  {failed&&revealed&&!pending&&!frozen&&<Button small disabled={busy} onClick={retrySavingAnswer}>Retry saving answer</Button>}
  {/* N157 · U1 S11 (flag v7Margin): why this card and its source, beside the round; never the answer. */}
  {card&&revealed&&<Margin notes={[
   ...(project?[{title:'Why this card',body:<p>{project.title}{card.checkpointTitle?' · '+card.checkpointTitle:''}</p>}]:[]),
   ...(card.sourceShort?[{title:'Source',body:<p>{card.sourceShort}{card.pageLabel?', p. '+card.pageLabel:''}</p>}]:[]),
  ]} sheet={false}/>}
  {run.status==='paused'&&<Button disabled={busy} onClick={()=>{void resume();}}>Resume this round</Button>}
  {frozen&&!busy&&<div className="v7-review-state">
   <p role="status">Your grade selection is saved on this device.</p>
   <Button disabled={!atomic} onClick={()=>{void retryGrade();}}>Retry grade confirmation</Button>
  </div>}
  {pending&&!busy&&<div className="v7-review-state"><p role="status">Your answer is recorded. Advance without grading again.</p><Button onClick={()=>{void retryAdvance();}}>Retry advance</Button></div>}
  {run.progress.done?<section className="v7-review-state"><p role="status">Round saved. {run.progress.graded} graded; {run.progress.skipped} skipped.</p>
   <Button variant="primary" onClick={()=>navigate('/review/done?run='+encodeURIComponent(run.id))}>See results</Button></section>
  :item&&run.status==='running'?<section className="v7-review-stage">
    {/* Keep the outgoing card's fade mounted while the next saved item loads. */}
    <AnimatePresence initial={false}>
    {card&&!unavailable&&<ReviewCard key={item.id} ref={attachCard} softExit={reviewMotion&&reduced} signature={signature} className={'v7-review-card '+subjectClass(subject)} aria-label="Review card" aria-busy={!!savingGrade}
     data-tracking={tracking||drag?true:undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up}
     onPointerCancel={()=>{dragStart.current=null;setTracking(false);setDrag(null);}}
     style={drag&&!reduced?{transform:dragTransform(drag)}:undefined} data-swipe={swiping?gradeNames[swiping-1].toLowerCase():undefined}>
     <div className="v7-review-card-meta">
      {project&&<><span className={'v7-tag '+subjectClass(subject)}><SubjectMark subject={subject}/><span>{subject==='Other'?project.subject.name:subject}</span></span><span className="v7-meta">{project.title}{card.checkpointTitle?' · '+card.checkpointTitle:''}</span></>}
      <p className="v7-eyebrow">{noteKindText(card.kind)}</p>
     </div>
     <div className="v7-review-front" tabIndex={-1} role="group" aria-label="Question"><ReviewMath source={faces.front} variant="card" interactiveMath/></div>
     {!revealed?<div className="v7-review-confidence"><p>How sure? <span className="v7-meta">Optional</span></p>
      <RadioGroup label="How sure?" value={confidence??undefined} onChange={setConfidence}
       onActivate={value=>setConfidence(confidence===value?null:value)}
       options={(['sure','unsure','guess'] as const).map(value=>({
        value,className:'v7-filter-chip',children:value[0].toUpperCase()+value.slice(1),
       }))}/></div>
     :<div className="v7-review-back" tabIndex={-1} role="group" aria-labelledby={answerHeading}
      data-v7-panel-motion={reducedPanel} data-motion-opacity={reducedPanel}>
      <p className="v7-eyebrow" id={answerHeading}>Answer</p><ReviewMath source={faces.back} variant="answer" interactiveMath/>
      <p className="v7-review-source">{card.sourceShort&&<span className="v7-meta">{card.sourceShort}{card.pageLabel?' p. '+card.pageLabel:''}</span>}
       {confidence&&<span className="v7-meta">You: {confidence[0].toUpperCase()+confidence.slice(1)}</span>}</p></div>}
     {savingGrade&&<span className="v7-review-pending" role="status">{frozen?'Confirming your grade…':'Saving answer…'}</span>}
     {swiping&&choices&&<p className="v7-review-swipe-label" aria-hidden="true">{gradeNames[swiping-1]} · {formatInterval(choices[swiping].delay/86_400_000)}</p>}
    </ReviewCard>}
    </AnimatePresence>
    {unavailable?<div className="v7-review-state"><p role="status">{lookup.isError?'Could not load this card. Retry the lookup.':'This card is no longer available for this review.'}</p>
     <Button disabled={busy||lookup.isError} onClick={()=>{void skip();}}>Skip stale card</Button><Button onClick={()=>{void lookup.refetch();}}>Retry card lookup</Button></div>
    :card?<>
     {isFlagOn('v7Scratch')&&<ScratchPad cardKey={item.id}/>}
     <FirstUseHint key={run.id} name="review-swipe" active={revealed}><p className="v7-review-hint">Swipe: right Good · left Again · up Easy</p></FirstUseHint>
    </>:<p role="status" className="v7-review-state">Loading the card…</p>}
  </section>:null}
  {item&&card&&changedItem!==item.id&&(!(pending||frozen)||busy)&&run.status==='running'&&!run.progress.done&&<Dock className="v7-review-dock">
   {!revealed?<Button variant="primary" onClick={reveal}>Show answer<kbd className="v7-review-key" aria-hidden="true">Space</kbd></Button>
   :<div className="v7-review-grades" role="group" aria-label="Grade answer"
    data-v7-panel-motion={reducedPanel} data-motion-opacity={reducedPanel}>{gradeNames.map((label,index)=>{const choice=choices?.[(index+1) as Rating];
    return <button key={label} type="button" data-grade={label.toLowerCase()} data-pending={savingGrade?.rating===index+1||undefined}
     disabled={busy||!choices} onClick={()=>{void grade((index+1) as Rating);}}
     aria-label={label+(choice?', next in '+formatInterval(choice.delay/86_400_000):'')+' ('+(index+1)+')'}>
     <span><GradeGlyph grade={label.toLowerCase() as GradeKey} size={14}/>{label}</span><small>{choice?formatInterval(choice.delay/86_400_000):'—'}</small><kbd className="v7-review-key" aria-hidden="true">{index+1}</kbd></button>;})}</div>}
  </Dock>}
 </main>;
}
