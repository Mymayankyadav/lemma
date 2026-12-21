import {Suspense,useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {getDayPlanApi} from '../../../data/day-plans';
import {getStudyApi} from '../../../data/study';
import {getTaskApi} from '../../../data/tasks';
import {Button} from '../../../ui/v7/Controls';
import {StatusIcon} from '../../../ui/v7/StatusDisplay';
import {formatShortDate} from '../../../lib/format';
import {dayKey} from '../model';
import {useToast} from '../../../ui/Toast';
import {retryLazy} from '../../../app/lazyModule';
import {commitPlannerSelection} from '../../planner/commit';
import {selectPlannerPlacements} from '../../planner/selection';
import {loadSuggestions,type Suggestions} from './suggestions';
import {suggestionLabel} from './quickAddModel';
import type {SuggestedBlock} from './DayGrid';
import {acceptSuggestion} from './acceptSuggestion';
import {useSurfaceBeta} from '../../../app/surfaceBeta';

const PlannerLaunch=retryLazy(()=>import('../../planner/Sheet'));

/** PLAN §6.6: the planner's one-day preview as a banner. Add all commits it atomically; Adjust opens the planner. */
export default function SuggestionsBanner({date,zone,openPlanner,onChanged,onPlannerClosed,onSuggest,inline=false,hideBanner=false,suggestedTimes}:{
 date:string;zone:string;openPlanner:boolean;onChanged:()=>void;onPlannerClosed:()=>void;
 /** Where the suggestions would land, so the grid can draw them. */
 onSuggest?:(items:SuggestedBlock[])=>void;
 inline?:boolean;hideBanner?:boolean;suggestedTimes?:ReactNode;
}){
 const repair=useStudyUi(),notify=useToast(),[data,setData]=useState<Suggestions|null>(null),[adjusting,setAdjusting]=useState(false),[busy,setBusy]=useState(false);
 const operation=useRef<{key:string;id:string}|null>(null),locked=useRef(false);
 const generation=useRef(0),previewRead=useRef(0),visibleKey=useRef<string|null>(null),viewKey=date+'|'+zone+'|'+String(repair);
 // Invalidate in-flight reads on navigation, while allowing Undo after returning to the same day.
 useLayoutEffect(()=>{
  visibleKey.current=viewKey;
  return()=>{visibleKey.current=null;generation.current+=1;previewRead.current+=1;};
 },[viewKey]);
 const refreshPreview=useCallback(()=>{
  if(visibleKey.current!==viewKey)return;
  const origin=generation.current,request=++previewRead.current;
  const publish=(next:Suggestions|null)=>{if(request===previewRead.current&&origin===generation.current&&visibleKey.current===viewKey)setData(next);};
  void loadSuggestions(date,zone,repair).then(publish,()=>publish(null));
 },[date,zone,repair,viewKey]);
 useEffect(()=>{setData(null);refreshPreview();},[refreshPreview]);
 const count=data?.result.placements.length??0;
 const beta=useSurfaceBeta();
 const addLabel=beta?'Add '+count+' suggested '+(count===1?'block':'blocks'):'Add all';
 useEffect(()=>{
  onSuggest?.((data?.result.placements??[]).map(place=>({id:place.taskId+':'+place.part,start:place.start,end:place.end,title:data!.tasks.find(task=>task.id===place.taskId)?.title??'Study task',...(inline?{busy,onAccept:()=>{void addAll(place.taskId+':'+place.part);}}:{})})));
  return()=>onSuggest?.([]);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[data,busy,inline]);
 async function addAll(only?:string){
  if(!data||locked.current||!count)return;
  // A receipt can use its captured preview only while no newer read has begun.
  const origin=generation.current,readAtStart=previewRead.current;
  locked.current=true;setBusy(true);
  try{
   if(only){
    const study=getStudyApi(),done=await acceptSuggestion(data,only,date,zone,study,getTaskApi());
    if(origin===generation.current&&readAtStart===previewRead.current){previewRead.current+=1;setData({...data,result:{...data.result,placements:data.result.placements.filter(place=>place.taskId+':'+place.part!==only)}});}
    else refreshPreview();
    onChanged();
    notify(done.created?'Added 1 block to your calendar':'This block is already planned',{tone:'success',...(done.created?{action:{label:'Undo',onClick:()=>{
     void study.deleteCalendarBlock(done.record.id,done.record.version).then(()=>{onChanged();refreshPreview();},()=>notify('Could not undo the block. It may have changed.',{tone:'danger'}));
    }}}:{})});
    return;
   }
   const key=date+':'+(only??'all'),plans=getDayPlanApi(),id=operation.current?.key===key?operation.current.id:crypto.randomUUID();operation.current={key,id};
   const selected=selectPlannerPlacements(data.result,new Set(only?[only]:data.result.placements.map(place=>place.taskId+':'+place.part)));
   const done=await commitPlannerSelection({from:date,through:date,zone,selection:selected,tasks:data.tasks,blocks:data.blocks,entries:data.entries},{tasks:getTaskApi(),study:getStudyApi(),plans},id);
   operation.current=null;
   if(origin===generation.current&&readAtStart===previewRead.current){previewRead.current+=1;setData(null);}
   else refreshPreview();
   onChanged();
   const added=only?1:count;
   notify((added===1?'Added 1 block':'Added '+added+' blocks')+' to your calendar',{tone:'success',...(done.actionNo!==null?{action:{label:'Undo',onClick:()=>{
    void plans.undoPlacements(done.actionNo!).then(()=>{onChanged();notify('Removed the planned blocks',{tone:'success'});},()=>notify('Could not undo the planner commit',{tone:'danger'}));}}}:{})});
  }catch(problem){notify((problem as Error).message||'Could not add the suggested blocks',{tone:'danger'});}
  finally{locked.current=false;setBusy(false);}
 }
 return <>
  {/* KC15/CD1: an info-tone banner in one 44 px row — a suggestion is not a success. "Adjust" stays an underlined link. */}
  {hideBanner?null:inline?<>{count>0?<Button small variant={beta?'ghost':'secondary'} className={beta?'v7-cal-add-suggestions':undefined}
    aria-label={beta?addLabel:'Add all '+count+' suggested blocks'} loading={busy} onClick={()=>{void addAll();}}>
    {beta?<><MEANING_ICON.suggested width={15} height={15} aria-hidden="true"/>{count} good {count===1?'time':'times'} · Add all</>:addLabel}
   </Button>
    :<Button small variant="ghost" onClick={()=>setAdjusting(true)}>Plan day</Button>}</>:count>0&&<div className="v7-cal-suggest v7-tone-info" role="region" aria-label="Suggested blocks">
   <StatusIcon tone="info" size={16}/>
   <p>{suggestionLabel(count)}{date===dayKey(new Date(),zone)?'':' for '+formatShortDate(date,{zone})} · <button type="button" className="v7-link-button" onClick={()=>setAdjusting(true)}>Adjust</button></p>
   <Button small variant="secondary" disabled={busy} onClick={()=>{void addAll();}}>{busy?'Adding…':addLabel}</Button>
  </div>}
  {(openPlanner||adjusting)&&<Suspense fallback={null}><PlannerLaunch v7 suggestedTimes={suggestedTimes} date={date} zone={zone} autoOpen hideTrigger onChanged={repair?onChanged:undefined} onClosed={()=>{setAdjusting(false);onPlannerClosed();onChanged();}}/></Suspense>}
 </>;
}
