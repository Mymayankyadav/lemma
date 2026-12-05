import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {isFlagOn} from '../../../flags';
import {recentExamReturn} from '../../../../supabase/functions/_shared/exam/return';
import '../../exam/exam.css';
import {MoreActions} from '../../../ui/v7/ActionSheet';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {formatShortDate} from '../../../lib/format';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {useEffect,useMemo,useState} from 'react';
import {Illustration} from '../../../ui/v7/Illustration';
import {Link,useLocation,useNavigate,useSearchParams,type Location} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {getApi} from '../../../data';
import {useDeckTree,useHome,useInsightData,useReviewPreview,useSettings} from '../../../data/hooks';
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
import {defaultSelection,manageableReviewBatch,maxCardsPerRound} from '../v6/selection';
import {activeSubject,subjectForecast,memoryStats,selectionFor,selectionForSlug,slugOf} from './reviewModel';
import {useStartRound} from './useStartRound';
import FirstCardPanel from '../../cards/v7/FirstCardPanel';
import './review-hub.css';

const allFilter:QueueFilter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
const maxSelectedDecks=256; // review_runs_command bounds the persisted deck selection.
const visibleDue=(node:DeckNode)=>node.due>0||node.children.some(child=>child.due>0);
const keysFor=(node:DeckNode)=>[node.key,...node.children.filter(child=>child.due>0).map(child=>child.key)];
const deckDue=(node:DeckNode)=>Math.max(node.due,node.children.reduce((sum,child)=>sum+child.due,0));

/** R0 · F05: "23 due + 2 new" for a round that mixes due and new cards. */
export function roundSplit(count:number,fresh:number):string{return (count-fresh)+' due + '+fresh+' new';}
/** PLAN §6.4 A: the review hub. One count, one button, then the shape of the week and the decks behind it. */
export default function ReviewHubV7(){
 const uiBeta=useSurfaceBeta();
 const repair=useStudyUi();
 const combineRounds=uiBeta;
 const reduceCounts=useMotionReduced()&&uiBeta;
 const navigate=useNavigate(),location=useLocation(),[params]=useSearchParams(),pathSlug=params.get('path');
 const decks=useDeckTree('selection'),settings=useSettings(),home=useHome(),insights=useInsightData(30);
 // A successful deck/settings refresh also refreshes scheduling buckets. This
 // includes returning from a grade, Undo or a note/path edit within one minute.
 const forecast=useQuery({queryKey:['path-review-forecast',decks.dataUpdatedAt,settings.dataUpdatedAt],queryFn:()=>getApi().getPathReviewForecast(),staleTime:60_000,
  // A new deck/settings fetch time is a new key: keep the last chart up while it refetches, never blank it to "Loading".
  placeholderData:previous=>previous,enabled:decks.isSuccess&&settings.isSuccess});
 const [restored,setRestored]=useState(false),[startedLink,setStartedLink]=useState<Location|null>(null);
 const [refreshedLink,setRefreshedLink]=useState<Location|null>(null);
 const [details,setDetails]=useState(false);
 const [active,setActive]=useState<DurableRun|null>(null),[sheet,setSheet]=useState(false);
 // The hub can stay mounted when a link changes its search parameters.
 const [picker,setPicker]=useState<{link:Location;keys:Set<string>}|null>(null);
 const selected=picker?.link===location?picker.keys:null;
 const [fullRound,setFullRound]=useState(false);
 const {start,busy,issue}=useStartRound();
 useEffect(()=>{
  let live=true;
  void resumeRun().then(run=>{if(live)setActive(run);}).catch(()=>{}).finally(()=>{if(live)setRestored(true);});
  return()=>{live=false;};
 },[]);
 const nodes=useMemo(()=>(decks.data??[]).filter(visibleDue),[decks.data]);
 const subjectBySlug=useMemo(()=>new Map((home.data?.projects??[]).map(project=>[project.slug,kitSubject(project.subject.name)])),[home.data]);
 const subjectOf=useMemo(()=>(slug:string):Subject=>subjectBySlug.get(slug)??'Other',[subjectBySlug]);
 const pathDecks=useMemo(()=>pathSlug?selectionForSlug(nodes,pathSlug):null,[nodes,pathSlug]);
 const selection=selected??pathDecks;
 const resumable=selection===null?active:null;
 const enabled=useMemo(()=>{
  if(!selection)return defaultSelection(nodes);
  return new Set(nodes.flatMap(node=>selection.has(node.key)?keysFor(node):
   node.children.filter(child=>child.due>0&&selection.has(child.key)).map(child=>child.key)));
 },[selection,nodes]);
 const selectedDeckIds=useMemo(()=>{
  // The URL names a project even when the cached picker predates its first eligible card.
  if(selected===null)return pathSlug?[`project:${pathSlug}` as const]:allFilter.decks;
  // A project key already includes its checkpoints. An empty selection has no query.
  return nodes.flatMap(node=>enabled.has(node.key)?[node.key]:
   node.children.filter(child=>enabled.has(child.key)).map(child=>child.key));
 },[selected,pathSlug,enabled,nodes]);
 const tooManyDecks=selectedDeckIds.length>maxSelectedDecks;
 const filter=selection===null?allFilter:selectedDeckIds.length&&!tooManyDecks?{...allFilter,decks:selectedDeckIds}:null;
 const cards=useReviewPreview(filter);
 const {refetch:refreshCards}=cards,{refetch:refreshDecks}=decks;
 const refreshingLink=!!pathSlug&&refreshedLink!==location;
 useEffect(()=>{
  if(!pathSlug)return;
  // A new link needs current eligibility, including when both reads have a fresh cached copy.
  let current=true;
  const options={cancelRefetch:false};
  void Promise.allSettled([refreshCards(options),refreshDecks(options)]).then(()=>{
   if(current)setRefreshedLink(location);
  });
  return ()=>{current=false;};
 },[location,pathSlug,refreshCards,refreshDecks]);
 const selectionLoading=filter!==null&&(refreshingLink||cards.isPlaceholderData||cards.isFetching||cards.fetchStatus==='paused'||decks.isFetching||settings.isFetching);
 const previewUnavailable=selectionLoading||cards.isRefetchError;
 const quota=settings.data?.reviewsPerDay??0;
 const eligible=useMemo(()=>(cards.data??[]).slice(0,Math.min(maxCardsPerRound,Math.max(0,quota))),[cards.data,quota]);
 const minutes=useReviewEstimate(eligible.length);
 const examEnabled=isFlagOn('examMode');
 const afterExam=examEnabled&&home.data?.exam?.sittings.some(sitting=>sitting.status==='finished'&&recentExamReturn(sitting,Date.now()));
 const roundMinutes=settings.data?.reviewBudget?.minutes??10, roundCards=settings.data?.reviewBudget?.cards??20;
 const {batch:manageable,secondsPerCard}=useMemo(()=>manageableReviewBatch(eligible,minutes,roundCards,roundMinutes),
  [eligible,minutes,roundCards,roundMinutes]);
 const offerManageable=!!afterExam&&!active&&manageable.length>0;
 const shortRound=combineRounds&&offerManageable&&!fullRound;
 const batch=shortRound?manageable:eligible;
 const segments=useMemo(()=>{
  const counts=new Map<Subject,number>();
  for(const card of batch){const subject=subjectOf(card.projectSlug);counts.set(subject,(counts.get(subject)??0)+1);}
  return [...counts].map(([subject,due])=>({subject,due})).sort((a,b)=>b.due-a.due||a.subject.localeCompare(b.subject));
 },[batch,subjectOf]);
 const current=useMemo(()=>activeSubject(nodes,subjectOf,enabled),[nodes,subjectOf,enabled]);
 const memory=useMemo(()=>memoryStats(insights.data?.reviews??[]),[insights.data]);
 const outlook=useMemo(()=>subjectForecast(forecast.data??[]),[forecast.data]);
 // Home already includes the after-exam state. Commit the round and its hero together.
 const waitingForExam=examEnabled&&home.isPending&&home.fetchStatus!=='paused';
 const loading=decks.isPending||(filter!==null&&cards.isPending)||settings.isPending||waitingForExam;
 // N151: a failed refresh with older numbers still in hand shows them with "as of", not the error.
 const failed=[decks,cards,settings].some(query=>query.isError&&query.data===undefined);
 // N151 · AN3: "as of HH:MM" beside the hub's numbers when any of them come from the saved copy, not the server.
 const asOf=useSavedCopyAt([decks,cards,settings,home,insights,forecast]);
 function resetDecks(){
  setPicker(null);
  if(pathSlug)navigate('/review',{replace:true});
 }
 function chooseDecks(next:Set<string>){
  if(refreshingLink)return;
  // The unrestricted filter can also restore all paths when their IDs exceed the command limit.
  if(nodes.length>maxSelectedDecks&&nodes.every(node=>next.has(node.key)))resetDecks();
  else setPicker({link:location,keys:next});
 }
 function toggleProject(node:DeckNode,value:boolean){
  const next=new Set(enabled);
  for(const key of keysFor(node))value?next.add(key):next.delete(key);
  chooseDecks(next);
 }
 function toggleChild(project:DeckNode,child:DeckNode,value:boolean){
  const next=new Set(enabled);
  // A checkpoint selection stays scoped if another checkpoint becomes due before Start.
  next.delete(project.key);
  value?next.add(child.key):next.delete(child.key);
  chooseDecks(next);
 }
 const waitingForRound=loading||!!afterExam&&!restored;
 const count=batch.length,totalDue=nodes.reduce((sum,node)=>sum+deckDue(node),0),fresh=batch.filter(card=>card.state.state===0).length;
 const nextDue=useQuery({queryKey:['next-study-due',decks.dataUpdatedAt,settings.dataUpdatedAt],
  enabled:repair&&!pathSlug&&!loading&&!failed&&totalDue===0,queryFn:async()=>await getApi().getNextStudyDue?.()??null});
 // V20: the count counts to its new value when the round changes (a subject, a deck, a refresh); shown at once on load.
 const shownCount=useAnimatedNumber(count,!loading&&!failed);
 const libraryCount=(home.data?.projects??[]).reduce((sum,project)=>sum+project.cardsCount,0);
 const empty=!loading&&!previewUnavailable&&!failed&&restored&&!active&&count===0&&totalDue===0;
 const hasCards=libraryCount>0||!!nextDue.data;
 const checkingLibrary=empty&&!hasCards&&(home.isPending||nextDue.isFetching);
 useEffect(()=>{
  if(params.get('start')!=='1'||startedLink===location||!restored||loading||previewUnavailable||failed)return;
  setStartedLink(location);
  if(resumable)navigate('/review/run?run='+encodeURIComponent(resumable.id),{replace:true});
  else if(batch.length)void start(batch,selectedDeckIds);
 },[params,location,startedLink,restored,loading,previewUnavailable,failed,resumable,batch,selectedDeckIds,navigate,start]);
 const reviewDetails=<>   <div className="v7-rv-section">
    {forecast.isError&&forecast.data===undefined?<div role="alert"><p className="v7-rv-note">Erratum: the forecast didn’t load. Try again.</p><Button small onClick={()=>{void forecast.refetch();}}>Retry forecast</Button></div>
     :outlook.data.length>0?<Chart compact title="Due each day" kind="stacked" data={outlook.data}
      series={outlook.series} format={value=>String(Math.round(value))}
      summary={(forecast.data??[]).reduce((sum,day)=>sum+day.due,0).toLocaleString()+' due in 14 days'}/>
     :<p role="status" className="v7-rv-note">Loading the forecast…</p>}
   </div>
   <section className="v7-rv-section" aria-label="Memory, last 30 days">
    <h2 className="v7-headline">Memory · 30 days</h2>
    <div className="v7-rv-tiles">
     {/* KC9: the kit's Stat tile — Numeric lg values, units at 60% in text.secondary after a no-break space, a reserved change row. */}
     <StatMeasure label="Recall" value={memory.recallPct===null?'–':String(memory.recallPct)} unit={memory.recallPct===null?'':'%'} change="Last 30 days"/>
     <StatMeasure label="Reviews" value={memory.reviews.toLocaleString()} unit="" change="Last 30 days"/>
     <StatMeasure label="Typical answer" value={memory.typicalSeconds===null?'–':String(memory.typicalSeconds)} unit={memory.typicalSeconds===null?'':'s'} change="Median"/>
    </div>
   </section>
</>;
 const time=shortRound?Math.max(1,Math.ceil(count*secondsPerCard/60)):minutes;
 const note=tooManyDecks?'Choose '+maxSelectedDecks+' decks or fewer to start a round':
  selectionLoading?(cards.fetchStatus==='paused'?'Reconnect to load the selected cards':'Loading selected cards…'):
  cards.isRefetchError?'Could not refresh the selected cards.':
  count?(time===null?'Estimating time…':'About '+time+' min at your pace'):totalDue>0?'Choose decks to review in Customise this round':'Nothing is due right now';
 const startLabel=shortRound?'Start manageable round':'Start review';
 return <main id="main-content" className="v7-page v7-rv" aria-label="Review">
  <HubHeader title="Review" extraAction={<MoreActions label="Review actions" title="Review" items={[
    {label:'Forecast and memory',icon:<ChartColumn/>,onClick:()=>setDetails(true)},
    {label:'Browse cards',icon:<Library/>,onClick:()=>navigate('/cards')},
   ]}/>}>
   {/* PA1/RV6: "Cards" means only the library under Paths, so the hub's tabs are Due and Practice. */}
   <nav className="v7-hub-tabs" aria-label="Review sections"><Link to="/review" aria-current="page">Due</Link><Link to="/practice">Practice</Link></nav>
  </HubHeader>
  {!combineRounds&&!waitingForRound&&offerManageable&&<section className="v7-exam-panel" aria-label="After-exam review">
   <h2 className="v7-subhead">A manageable round</h2>
   <p>{manageable.length} cards · about {Math.max(1,Math.ceil(manageable.length*secondsPerCard/60))} min</p>
   <div className="v7-exam-actions"><Button disabled={busy||previewUnavailable} onClick={()=>{void start(manageable,selectedDeckIds)}}>Start manageable round</Button></div>
  </section>}
  {empty&&!checkingLibrary&&(!hasCards?<FirstCardPanel reviewEmpty fallback={<EmptyMoment art="review" title="No cards yet"
   action={{label:'Create your first card',to:'/cards?new=1'}}/>}/>
   :<EmptyMoment art="review" title="Nothing due" action={{label:'Practice instead',to:'/practice'}}>
    {nextDue.data&&<>Next review · <time dateTime={nextDue.data.day}>{formatShortDate(nextDue.data.day,{zone:settings.data?.timeZone})}</time>
     {' · '+nextDue.data.count+(nextDue.data.count===1?' card':' cards')}</>}
   </EmptyMoment>)}
  {(waitingForRound||checkingLibrary)&&<div role="status" className="v7-rv-hero v7-rv-pending">
   <p className="v7-rv-note">Loading review decks…</p><span aria-hidden="true"/><span aria-hidden="true"/>
  </div>}
  {!waitingForRound&&failed&&<div role="alert" className="v7-rv-error"><p>Erratum: your review decks didn’t load. Try again.</p>
   <Button onClick={()=>{void decks.refetch();if(filter)void cards.refetch();void settings.refetch();}}>Retry</Button></div>}
  {!waitingForRound&&!failed&&!empty&&<>
   <section className="v7-rv-hero" aria-label="Review counts" data-v7-layer="raised">
    {shortRound&&<h2 className="v7-card-title">A manageable round</h2>}
    {/* A2 · IL-03: all caught up. */}
    {count===0&&totalDue===0&&<Illustration name="review" width={120} className="v7-rv-art"/>}
    <p className="v7-rv-figure" key={reduceCounts?[...enabled].join(','):undefined} aria-busy={selectionLoading||undefined}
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
    <p className="v7-rv-note">{note}{!previewUnavailable&&totalDue>count?' · '+(totalDue-count).toLocaleString()+' more due later':''}{asOf!==null&&<> <AsOf at={asOf} zone={settings.data?.timeZone}/></>}</p>
    {cards.isRefetchError&&<button type="button" className="v7-rv-link" disabled={selectionLoading} onClick={()=>{void cards.refetch();}}>Retry selected cards</button>}
    {/* B5: a 6 px meter split into subject segments with 2 px page-colour gaps, then a wrapping legend of glyph, subject and
        count. Nothing is cut at 320 px, and the parts add up to the hero number. Each legend item narrows the round. */}
    {segments.length>0&&<div className="v7-rv-split">
     <div className="v7-rv-split-bar" aria-hidden="true">{segments.map(segment=><span key={segment.subject} className={subjectClass(segment.subject)} style={{flexGrow:segment.due}}/>)}</div>
     <div className="v7-rv-split-legend" role="group" aria-label="Subjects in this round">
      {segments.map(segment=><button key={segment.subject} type="button" className={'v7-rv-subject '+subjectClass(segment.subject)} aria-pressed={current===segment.subject}
       onClick={()=>current===segment.subject?resetDecks():chooseDecks(selectionFor(nodes,subjectOf,segment.subject))}>
       <SubjectMark subject={segment.subject}/><span>{segment.subject}</span><strong>{segment.due}</strong></button>)}
     </div>
    </div>}
    {issue&&<p role="alert" className="v7-rv-note">{issue}</p>}
    {resumable?<Button variant="primary" onClick={()=>navigate('/review/run?run='+encodeURIComponent(resumable.id))}>
     {'Resume · '+Math.min(resumable.progress.total,resumable.progress.position+1)+' of '+resumable.progress.total}</Button>
    :<Button variant="primary" aria-label={repair||shortRound?startLabel+', '+count+(count===1?' card':' cards'):'Start '+count+' cards'} disabled={previewUnavailable||count===0} loading={busy}
     onClick={()=>{void start(batch,selectedDeckIds);}}>{startLabel}</Button>}
    <Button variant="ghost" className="v7-rv-customise" onClick={()=>setSheet(true)} disabled={refreshingLink||nodes.length===0}>Customise this round</Button>
   </section>
   {pathSlug&&selected===null&&<p className="v7-rv-note">Showing this path only. <button type="button" className="v7-rv-link" onClick={resetDecks}>Show all decks</button></p>}
   {nodes.length===0&&count===0&&<p role="status" className="v7-rv-note">No cards due. Your review queue is clear.</p>}
   {reviewDetails}
   {nodes.length>0&&<section className="v7-rv-section" aria-label="Review deck selection">
    <h2 className="v7-headline">Decks</h2>
    <ul className="v7-rv-decks">
     {nodes.map(node=>{
      const subject=subjectOf(slugOf(node.key));
      // KC21: a 64 px row with a 40 px leading tile on the subject tint showing the subject glyph.
      return <li key={node.key} className={subjectClass(subject)}>
       <span className="v7-rv-tile" aria-hidden="true"><SubjectMark subject={subject}/></span>
       <Switch label={node.label+' · '+deckDue(node)+' due'}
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
    {combineRounds&&offerManageable&&manageable.length<eligible.length&&<Switch label={'Use all '+eligible.length+' eligible cards'} checked={fullRound} onChange={setFullRound}/>}
    <p className="v7-rv-note">Choose which decks and checkpoints feed this round. The daily limit is {Math.max(0,quota)} cards.</p>
    {nodes.map(node=><div key={node.key} className="v7-rv-group">
     <Switch label={node.label} checked={keysFor(node).every(key=>enabled.has(key))} onChange={value=>toggleProject(node,value)}/>
     {node.children.filter(child=>child.due>0).map(child=><div key={child.key} className="v7-rv-child">
      <Switch label={child.label+' · '+child.due+' due'} checked={enabled.has(child.key)} onChange={value=>toggleChild(node,child,value)}/></div>)}
    </div>)}
    <Button variant="ghost" onClick={resetDecks}>Reset to all decks</Button>
   </div>
  </Sheet>
 </main>;
}
