import {StudySectionHeader,StudySearchButton,StudyTabs} from '../../../app/v7/StudyTabs';
import {useOsNavigation} from '../../../app/v7/osNavPreference';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {isFlagOn} from '../../../flags';
import {recentExamReturn} from '../../../../supabase/functions/_shared/exam/return';
import '../../exam/exam.css';
import {MoreActions} from '../../../ui/v7/ActionSheet';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {formatShortDate} from '../../../lib/format';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {getApi} from '../../../data';
import {useDeckTree,useHome,useInsightData,useReviewItems,useSettings} from '../../../data/hooks';
import type {DeckNode,QueueFilter} from '../../../data/types';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {Button,Switch} from '../../../ui/v7/Controls';
import {Sheet} from '../../../ui/v7/Sheet';
import {Chart} from '../../../ui/v7/Chart';
import {SubjectMark,subjectClass,type Subject} from '../../../ui/v7/Subject';
import {StatMeasure} from '../../../ui/v7/StatusDisplay';
import {AsOf} from '../../../ui/v7/AsOf';
import {useSavedCopyAt} from '../../../ui/v7/savedCopy';
import {useAnimatedNumber} from '../../../ui/v7/useAnimatedNumber';
import {useMotionReduced} from '../../../ui/v7/effects';
import {ChartColumn,ChevronRight,Library} from 'lucide-react';
import {kitSubject} from '../../atlas/v7/model';
import {resumeRun,type DurableRun} from '../../review-run/v6/adapter';
import {useReviewEstimate} from '../v6/estimate';
import {defaultSelection,manageableReviewBatch,reviewBatch} from '../v6/selection';
import {studyClock} from '../../../lib/calendar';
import {activeSubject,subjectForecast,memoryStats,selectionFor,selectionForSlug,slugOf,reviewDataVersion,hasScheduledReviews} from './reviewModel';
import {useStartRound} from './useStartRound';
import FirstCardPanel from '../../cards/v7/FirstCardPanel';
import {queryWaiting,queryFailed,studyStatus} from '../../cards/v7/studyStatus';
import {v12On} from '../../../ui/v12/flag';
import './review-hub.css';

const allFilter:QueueFilter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
const visibleDue=(node:DeckNode)=>node.due>0||node.children.some(child=>child.due>0);
const keysFor=(node:DeckNode)=>[node.key,...node.children.filter(child=>child.due>0).map(child=>child.key)];

/** R0 · F05: "23 due + 2 new" for a round that mixes due and new cards. */
export function roundSplit(count:number,fresh:number):string{return (count-fresh)+' due + '+fresh+' new';}
/** PLAN §6.4 A: the review hub. One count, one button, then the shape of the week and the decks behind it. */
export default function ReviewHubV7(){
 const osNavigation=useOsNavigation();
 const uiBeta=useSurfaceBeta();
 const repair=useStudyUi();
 const combineRounds=uiBeta;
 const reduceCounts=useMotionReduced()&&uiBeta;
 const navigate=useNavigate(),[params]=useSearchParams(),pathSlug=params.get('path');
 const decks=useDeckTree(),cards=useReviewItems(allFilter),settings=useSettings(),home=useHome(),insights=useInsightData(30);
 const version=useMemo(()=>reviewDataVersion(decks.data,settings.data,cards.data,home.data?.projects,insights.data?.reviews,insights.data?.aggregate),
  [decks.data,settings.data,cards.data,home.data,insights.data]);
 const forecast=useQuery({queryKey:['path-review-forecast',version],queryFn:()=>getApi().getPathReviewForecast(),staleTime:60_000,
  placeholderData:previous=>previous,enabled:!!decks.data&&!!settings.data&&![cards,home,insights].some(queryWaiting)});
 const [restoreAttempt,setRestoreAttempt]=useState(0),[restoreFailed,setRestoreFailed]=useState(false);
 const [restored,setRestored]=useState(false),[autoStarted,setAutoStarted]=useState(false);
 const [details,setDetails]=useState(false);
 const [active,setActive]=useState<DurableRun|null>(null),[selected,setSelected]=useState<Set<string>|null>(null),[sheet,setSheet]=useState(false);
 const [fullRound,setFullRound]=useState(false);
 const {start,busy,issue}=useStartRound();
 useEffect(()=>{
  let live=true;
  void Promise.resolve().then(()=>resumeRun()).then(run=>{if(live)setActive(run);})
   .catch(()=>{if(live)setRestoreFailed(true);}).finally(()=>{if(live)setRestored(true);});
  return()=>{live=false;};
 },[restoreAttempt]);
 const nodes=useMemo(()=>(decks.data??[]).filter(visibleDue),[decks.data]);
 const subjectBySlug=useMemo(()=>new Map((home.data?.projects??[]).map(project=>[project.slug,kitSubject(project.subject.name)])),[home.data]);
 const subjectOf=useMemo(()=>(slug:string):Subject=>subjectBySlug.get(slug)??'Other',[subjectBySlug]);
 const scoped=useMemo(()=>!!pathSlug&&selectionForSlug(nodes,pathSlug).size>0,[nodes,pathSlug]);
 const enabled=useMemo(()=>{
  if(selected)return selected;
  const only=pathSlug?selectionForSlug(nodes,pathSlug):null;
  return only&&(repair||only.size)?only:defaultSelection(nodes);
 },[selected,nodes,pathSlug,repair]);
 const quota=settings.data?.reviewsPerDay??0;
 const result=useMemo(()=>reviewBatch(nodes,cards.data??[],enabled,quota),[nodes,cards.data,enabled,quota]);
 const minutes=useReviewEstimate(result.batch.length);
 const examEnabled=isFlagOn('examMode');
 const afterExam=examEnabled&&home.data?.exam?.sittings.some(sitting=>sitting.status==='finished'&&recentExamReturn(sitting,Date.now()));
 const roundMinutes=settings.data?.reviewBudget?.minutes??10, roundCards=settings.data?.reviewBudget?.cards??20;
 const {batch:manageable,secondsPerCard}=useMemo(()=>manageableReviewBatch(result.batch,minutes,roundCards,roundMinutes),
  [result.batch,minutes,roundCards,roundMinutes]);
 const offerManageable=!!afterExam&&!active&&manageable.length>0;
 const shortRound=combineRounds&&offerManageable&&!fullRound;
 const batch=shortRound?manageable:result.batch;
 const segments=useMemo(()=>{
  const counts=new Map<Subject,number>();
  for(const card of batch){const subject=subjectOf(card.projectSlug);counts.set(subject,(counts.get(subject)??0)+1);}
  return [...counts].map(([subject,due])=>({subject,due})).sort((a,b)=>b.due-a.due||a.subject.localeCompare(b.subject));
 },[batch,subjectOf]);
 const current=useMemo(()=>activeSubject(nodes,subjectOf,enabled),[nodes,subjectOf,enabled]);
 const aggregate=insights.data?.aggregate;
 // The bounded aggregate carries no durations: read the median of the same thirty study days separately.
 const answerMedian=useQuery({queryKey:['review-answer-median',insights.dataUpdatedAt,settings.data?.timeZone,settings.data?.rolloverHour],
  enabled:!!aggregate?.reviews&&!!settings.data,staleTime:300_000,
  queryFn:()=>{
   // The same window as the aggregate it completes.
   const clock=studyClock(settings.data!.rolloverHour,settings.data!.timeZone),now=insights.dataUpdatedAt;
   const start=clock.dayStart(clock.dayIndex(now)-29);
   return getApi().getMedianAnswerMs(new Date(start).toISOString(),new Date(now).toISOString());
  }});
 const memory=useMemo(()=>memoryStats(insights.data?.reviews??[],aggregate,answerMedian.data),[insights.data,aggregate,answerMedian.data]);
 const outlook=useMemo(()=>subjectForecast(forecast.data??[]),[forecast.data]);
 // Home supplies both the after-exam state and the OS-F9 consistency check.
 // Keep the same layout through background reads with an existing snapshot.
 const baseLoading=[decks,cards,settings,home].some(queryWaiting)||!!afterExam&&queryWaiting(insights);
 const loading=baseLoading||!restored;
 const failed=[decks,cards,settings].some(queryFailed)||restoreFailed;
 // N151 · AN3: "as of HH:MM" beside the hub's numbers when any of them come from the saved copy, not the server.
 const asOf=useSavedCopyAt([decks,cards,settings,home,insights,forecast]);
 function toggleProject(node:DeckNode,value:boolean){
  const next=new Set(enabled);
  for(const key of keysFor(node))value?next.add(key):next.delete(key);
  setSelected(next);
 }
 function toggleChild(project:DeckNode,child:DeckNode,value:boolean){
  const next=new Set(enabled);
  value?next.add(child.key):next.delete(child.key);
  if(project.children.filter(node=>node.due>0).every(node=>next.has(node.key)))next.add(project.key);else next.delete(project.key);
  setSelected(next);
 }
 const count=batch.length,totalDue=result.allDue,fresh=batch.filter(card=>card.state.state===0).length;
 const noDue=!active&&count===0&&totalDue===0;
 // These two reads only matter for an empty queue. Start them together, even
 // while the unfinished round is being restored. The library owns first-use.
 const homeDue=home.data?.due??0;
 const checkLibrary=!baseLoading&&!failed&&noDue&&homeDue===0;
 const library=useQuery({queryKey:['cards','review-library'],enabled:checkLibrary,
  queryFn:()=>getApi().searchCardsPage({query:'',offset:0})});
 const checkNext=checkLibrary&&repair&&!pathSlug;
 const nextDue=useQuery({queryKey:['next-study-due',version],enabled:checkNext,
  queryFn:async()=>await getApi().getNextStudyDue?.()??null,placeholderData:previous=>previous});
 // V20: the count counts to its new value when the round changes (a subject, a deck, a refresh); shown at once on load.
 const shownCount=useAnimatedNumber(count,!loading&&!failed);
 // OS-F9 (Owner: Review said "No cards yet" while Today offered 20 and Paths showed 36 overdue): Today's count comes from
 // the home snapshot, the deck tree and queue from their own reads. When the snapshot says cards are due and those reads came
 // back empty, the reads are the suspect (a stale or interrupted copy): read them again once, and if they still disagree say
 // so, with Retry, instead of "No cards yet". ("36 overdue" on Paths counts checkpoints, not cards.)
 const disagree=!loading&&!failed&&restored&&!active&&count===0&&totalDue===0&&homeDue>0;
 const reread=useRef(false),[rereading,setRereading]=useState(false);
 useEffect(()=>{
  if(!disagree||reread.current)return;
  reread.current=true;setRereading(true);
  void Promise.allSettled([decks.refetch(),cards.refetch(),settings.refetch()]).finally(()=>setRereading(false));
 },[disagree,decks,cards,settings]);
 const guardPending=rereading||disagree&&!reread.current;
 const libraryEmpty=library.data?.rows?.length===0&&library.data.nextOffset===null&&!nextDue.data;
 const projects=useQuery({queryKey:['projects'],queryFn:()=>getApi().listProjects(),enabled:checkLibrary&&libraryEmpty});
 const checkingLibrary=checkLibrary&&(queryWaiting(library)||checkNext&&queryWaiting(nextDue)||libraryEmpty&&queryWaiting(projects));
 const status=studyStatus({
  pending:loading||guardPending||checkingLibrary,
  failed:failed||noDue&&queryFailed(home)||checkLibrary&&(queryFailed(library)||libraryEmpty&&queryFailed(projects))||disagree&&!guardPending,
  empty:noDue,
 });
 const waitingForRound=status==='loading';
 function retry(){
  if(restoreFailed){setRestoreFailed(false);setRestored(false);setRestoreAttempt(value=>value+1);}
  if(disagree){reread.current=true;setRereading(true);}
  const reads:Promise<unknown>[]=[decks.refetch(),cards.refetch(),settings.refetch(),home.refetch()];
  if(checkLibrary)reads.push(library.refetch());
  if(checkNext)reads.push(nextDue.refetch());
  if(checkLibrary&&libraryEmpty)reads.push(projects.refetch());
  void Promise.allSettled(reads).finally(()=>setRereading(false));
 }
 useEffect(()=>{
  if(params.get('start')!=='1'||autoStarted||status!=='ready')return;
  setAutoStarted(true);
  if(active)navigate('/review/run?run='+encodeURIComponent(active.id),{replace:true});
  else if(batch.length)void start(batch,[...enabled]);
 },[params,autoStarted,status,active,batch,enabled,navigate,start]);
 const reviewDetails=<>   <div className="v7-rv-section">
    {forecast.isError&&forecast.data===undefined?<div role="alert"><p className="v7-rv-note">Erratum: the forecast didn’t load. Try again.</p><Button small onClick={()=>{void forecast.refetch();}}>Retry forecast</Button></div>
     :hasScheduledReviews(forecast.data)?<Chart compact title="Due each day" kind="stacked" data={outlook.data}
      series={outlook.series} format={value=>String(Math.round(value))}
      summary={(forecast.data??[]).reduce((sum,day)=>sum+day.due,0).toLocaleString()+' due in 14 days'}/>
     :forecast.data===undefined&&forecast.fetchStatus==='paused'?<p className="v7-rv-note">Connect to load the forecast.</p>
     :queryWaiting(forecast)?<p role="status" className="v7-rv-note">Loading the forecast…</p>
     :<p className="v7-rv-note">No reviews scheduled in the next 14 days</p>}
   </div>
   <section className="v7-rv-section" aria-label="Memory, last 30 days">
    <h2 className="v7-headline">Memory · 30 days</h2>
    {queryWaiting(insights)?<p className="v7-rv-note">Loading memory…</p>
     :queryFailed(insights)?<p className="v7-rv-note">Memory stats didn’t load. <button type="button" className="v7-rv-link" onClick={()=>{void insights.refetch();}}>Retry</button></p>
     :memory.reviews===0?<p className="v7-rv-note">Stats appear after your first reviews</p>
     :<div className="v7-rv-tiles">
     {/* KC9: the kit's Stat tile — Numeric lg values, units at 60% in text.secondary after a no-break space, a reserved change row. */}
     <StatMeasure label="Recall" value={memory.recallPct===null?'–':String(memory.recallPct)} unit={memory.recallPct===null?'':'%'} change="Last 30 days"/>
     <StatMeasure label="Reviews" value={memory.reviews.toLocaleString()} unit="" change="Last 30 days"/>
     <StatMeasure label="Typical answer" value={memory.typicalSeconds===null?'–':String(memory.typicalSeconds)} unit={memory.typicalSeconds===null?'':'s'} change="Median"/>
    </div>}
   </section>
</>;
 const time=shortRound?Math.max(1,Math.ceil(count*secondsPerCard/60)):minutes;
 const note=count?(time===null?'Estimating time…':'About '+time+' min at your pace'):totalDue>0?'Choose decks to review in Customise this round':active?'Your unfinished round is ready to resume':'Nothing is due right now';
 const startLabel=shortRound?'Start manageable round':'Start review';
 return <main id="main-content" className="v7-page v7-rv" aria-label="Review" data-study-status={status}>
  {v12On()?<StudySectionHeader title="Review" actions={[<StudySearchButton key="search"/>,<MoreActions key="more" label="Review actions" title="Review" items={[{label:'Forecast and memory',icon:<ChartColumn/>,onClick:()=>setDetails(true)},{label:'Browse cards',icon:<Library/>,onClick:()=>navigate('/cards')}]}/>]}/>:<HubHeader title="Review" extraAction={<MoreActions label="Review actions" title="Review" items={[
    {label:'Forecast and memory',icon:<ChartColumn/>,onClick:()=>setDetails(true)},
    {label:'Browse cards',icon:<Library/>,onClick:()=>navigate('/cards')},
   ]}/>}>
   {/* PA1/RV6: "Cards" means only the library under Paths, so the hub's tabs are Due and Practice. */}
   {osNavigation?<StudyTabs current="review"/>:<nav className="v7-hub-tabs" aria-label="Review sections"><Link to="/review" aria-current="page">Due</Link><Link to="/practice">Practice</Link></nav>}
  </HubHeader>}
  {!combineRounds&&status==='ready'&&offerManageable&&<section className="v7-exam-panel" aria-label="After-exam review">
   <h2 className="v7-subhead">A manageable round</h2>
   <p>{manageable.length} cards · about {Math.max(1,Math.ceil(manageable.length*secondsPerCard/60))} min</p>
   <div className="v7-exam-actions"><Button disabled={busy} onClick={()=>{void start(manageable,[...enabled])}}>Start manageable round</Button></div>
  </section>}
  {status==='empty'&&(libraryEmpty?<FirstCardPanel reviewEmpty libraryEmpty hasPaths={(projects.data??[]).some(path=>!path.system&&path.status!=='archived')}
   fallback={v12On()?<div className="v7-rv-first"><EmptyMoment art="review" title="No cards yet"/>
    <Link className="v7-button v7-primary" to="/cards?new=1"><span>Create your first card</span></Link></div>
    :<EmptyMoment art="review" title="No cards yet" action={{label:'Create your first card',to:'/cards?new=1'}}/>}/>
   :<><EmptyMoment art="review" title="Nothing due" action={{label:'Practice instead',to:'/practice'}}>
    {nextDue.data&&<>Next review · <time dateTime={nextDue.data.day}>{formatShortDate(nextDue.data.day,{zone:settings.data?.timeZone})}</time>
     {' · '+nextDue.data.count+(nextDue.data.count===1?' card':' cards')}</>}
   </EmptyMoment>
   {nextDue.isError&&<button type="button" className="v7-rv-link" onClick={()=>{void nextDue.refetch();}}>Retry next review date</button>}
   {reviewDetails}</>)}
  {waitingForRound&&<div role="status" className="v7-rv-hero v7-rv-pending">
   <p className="v7-rv-note">Loading review decks…</p><span aria-hidden="true"/><span aria-hidden="true"/>
  </div>}
  {status==='error'&&<div role="alert" className="v7-rv-error">
   <p>{disagree?'Today counts '+homeDue+' '+(homeDue===1?'card':'cards')+' due, but your review decks came back empty. Try again.':'Erratum: your review decks didn’t load. Try again.'}</p>
   <Button onClick={retry}>Retry</Button></div>}
  {status==='ready'&&<>
   <section className="v7-rv-hero" aria-label="Review counts" data-v7-layer="raised">
    {shortRound&&<h2 className="v7-card-title">A manageable round</h2>}
    <p className="v7-rv-figure" key={reduceCounts?[...enabled].join(','):undefined}
     data-v7-panel-motion={reduceCounts?'':undefined} data-motion-opacity={reduceCounts?'':undefined}>
     <strong aria-label="Cards in this round">{shownCount}</strong><span>{count===1?'card':'cards'}{shortRound?'':' today'}</span>
    </p>
    {/* R0 · F05: when the round includes new cards, the hero says so, so it agrees with Today's and the tab's due count. */}
    {repair&&count===0&&totalDue===0&&nextDue.data&&<p className="v7-rv-note" role="status">
     Next review · <time dateTime={nextDue.data.day}>{new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeZone:'UTC'}).format(new Date(nextDue.data.day+'T12:00:00Z'))}</time>
     {' · '+nextDue.data.count+(nextDue.data.count===1?' card':' cards')}
    </p>}
    {repair&&nextDue.isError&&<button type="button" className="v7-rv-link" onClick={()=>{void nextDue.refetch();}}>Retry next review date</button>}
    {fresh>0&&<p className="v7-rv-note" data-split="">{roundSplit(count,fresh)}</p>}
    <p className="v7-rv-note">{note}{totalDue>count?' · '+(totalDue-count).toLocaleString()+' more due later':''}{asOf!==null&&<> <AsOf at={asOf} zone={settings.data?.timeZone}/></>}</p>
    {/* B5: a 6 px meter split into subject segments with 2 px page-colour gaps, then a wrapping legend of glyph, subject and
        count. Nothing is cut at 320 px, and the parts add up to the hero number. Each legend item narrows the round. */}
    {segments.length>0&&<div className="v7-rv-split">
     <div className="v7-rv-split-bar" aria-hidden="true">{segments.map(segment=><span key={segment.subject} className={subjectClass(segment.subject)} style={{flexGrow:segment.due}}/>)}</div>
     <div className="v7-rv-split-legend" role="group" aria-label="Subjects in this round">
      {segments.map(segment=><button key={segment.subject} type="button" className={'v7-rv-subject '+subjectClass(segment.subject)} aria-pressed={current===segment.subject}
       onClick={()=>setSelected(current===segment.subject?selectionFor(nodes,subjectOf,null):selectionFor(nodes,subjectOf,segment.subject))}>
       <SubjectMark subject={segment.subject}/><span>{segment.subject}</span><strong>{segment.due}</strong></button>)}
     </div>
    </div>}
    {issue&&<p role="alert" className="v7-rv-note">{issue}</p>}
    {active&&!(repair&&pathSlug)?<Button variant="primary" onClick={()=>navigate('/review/run?run='+encodeURIComponent(active.id))}>
     {'Resume · '+Math.min(active.progress.total,active.progress.position+1)+' of '+active.progress.total}</Button>
    :<Button variant="primary" aria-label={repair||shortRound?startLabel+', '+count+(count===1?' card':' cards'):'Start '+count+' cards'} disabled={count===0} loading={busy}
     onClick={()=>{void start(batch,[...enabled]);}}>{startLabel}</Button>}
    {totalDue>0&&<Button variant="ghost" className="v7-rv-customise" onClick={()=>setSheet(true)} disabled={nodes.length===0}>Customise this round</Button>}
   </section>
   {pathSlug&&scoped&&selected===null&&<p className="v7-rv-note">Showing this path only. <button type="button" className="v7-rv-link" onClick={()=>{setSelected(null);navigate('/review',{replace:true});}}>Show all decks</button></p>}
   {reviewDetails}
   {nodes.length>0&&<section className="v7-rv-section" aria-label="Review deck selection">
    <h2 className="v7-headline">Decks</h2>
    <ul className="v7-rv-decks">
     {nodes.map(node=>{
      const subject=subjectOf(slugOf(node.key));
      // KC21: a 64 px row with a 40 px leading tile on the subject tint showing the subject glyph.
      return <li key={node.key} className={subjectClass(subject)}>
       <span className="v7-rv-tile" aria-hidden="true"><SubjectMark subject={subject}/></span>
       <Switch label={node.label+' · '+Math.max(node.due,node.children.reduce((sum,child)=>sum+child.due,0))+' due'}
        checked={keysFor(node).every(key=>enabled.has(key))} onChange={value=>toggleProject(node,value)}/>
       {/* KC21: a chevron wherever the row leads somewhere — here, to the checkpoints that feed this deck. */}
       {node.children.some(child=>child.due>0)&&<button type="button" className="v7-rv-chevron" aria-label={'Checkpoints in '+node.label} onClick={()=>setSheet(true)}><ChevronRight aria-hidden="true"/></button>}
      </li>;
     })}
    </ul>
    <Link className="v7-rv-limit" to="/settings?section=study"><span>Daily limit</span><span className="v7-meta">{Math.max(0,quota)}</span><ChevronRight aria-hidden="true"/></Link>
   </section>}
  </>}
  <Sheet open={details} onClose={()=>setDetails(false)} title="Forecast and memory">{details&&reviewDetails}</Sheet>
  <Sheet open={sheet} onClose={()=>setSheet(false)} title="Customise this round" eyebrow={count+' cards · '+note}
   footer={<Button variant="primary" onClick={()=>setSheet(false)}>Done</Button>}>
   <div className="v7-rv-sheet">
    {combineRounds&&offerManageable&&manageable.length<result.batch.length&&<Switch label={'Use all '+result.batch.length+' eligible cards'} checked={fullRound} onChange={setFullRound}/>}
    <p className="v7-rv-note">Choose which decks and checkpoints feed this round. The daily limit is {Math.max(0,quota)} cards.</p>
    {nodes.map(node=><div key={node.key} className="v7-rv-group">
     <Switch label={node.label} checked={keysFor(node).every(key=>enabled.has(key))} onChange={value=>toggleProject(node,value)}/>
     {node.children.filter(child=>child.due>0).map(child=><div key={child.key} className="v7-rv-child">
      <Switch label={child.label+' · '+child.due+' due'} checked={enabled.has(child.key)} onChange={value=>toggleChild(node,child,value)}/></div>)}
    </div>)}
    <Button variant="ghost" onClick={()=>{setSelected(null);if(pathSlug)navigate('/review',{replace:true});}}>Reset to all decks</Button>
   </div>
  </Sheet>
 </main>;
}
