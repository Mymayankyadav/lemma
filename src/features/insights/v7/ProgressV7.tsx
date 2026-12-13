import {useOsNavigation} from '../../../app/v7/osNavPreference';
import {hubLoadState} from '../../../app/v12/hubLoadState';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {MoreActions} from '../../../ui/v7/ActionSheet';
import {GoalEditor} from './GoalEditor';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {useBaseSurfaceMotion,useSurfaceBeta} from '../../../app/surfaceBeta';
import {GRADES,GRADE_KEYS} from '../../../ui/v7/grades';
import {Illustration} from '../../../ui/v7/Illustration';
import {useMemo,useState} from 'react';
import {queryOptions,useQuery,type QueryClient} from '@tanstack/react-query';
import {useCalendarIdentity} from '../../../data/study/calendarRange';
import {authSignedOut} from '../../../data/authBoundary';
import {Link,useSearchParams} from 'react-router';
import {getStudyApi} from '../../../data/study';
import {getGoalApi} from '../../../data/study-goals';
import type {GoalRecord} from '../../../data/study-goals/contract';
import type {StudyEntryRecord,StudyRange} from '../../../data/study/contract';
import {insightQuery,useInsightData,useSettings,useSubjects} from '../../../data/hooks';
import {buildInsights} from '../../../lib/insights';
import {formatDuration,formatShortDate,ownerZone} from '../../../lib/format';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {Button,Meter,Segmented,Sheet,Skeleton,StatTile,Stepper} from '../../../ui/v7/components';
import {Chart,Heatmap,HorizontalBars} from '../../../ui/v7/Chart';
import {StatusBadge} from '../../../ui/v7/Status';
import {kitSubject,subjectToken} from '../../atlas/v7/model';
import {civilDay,effortSummary} from '../../progress-v6/model';
import {goalSavedMinutes} from '../../progress-v6/goal-model';
import {almanacPeriod,asRange,changeChip,coveringSpan,currentPeriod,goalView,groupDays,insightDays,insightSentences,previousPeriod,ranges,stackColumns,type ProgressRange} from './progressModel';
import {CalendarDays,ChartColumn,ChevronRight,Plus,Share2} from 'lucide-react';
import {useToast} from '../../../ui/Toast';
import './progress.css';
import {isFlagOn} from '../../../flags';
import {v12On} from '../../../ui/v12/flag';


type Tab='overview'|'learning';
const minutes=(value:number)=>formatDuration(value);
/** Column charts label their axis in whole minutes below an hour and in hours above, so ticks fit the 40 px gutter. */
const axis=(value:number)=>value<60?Math.round(value)+' min':(Math.round(value/6)/10).toLocaleString('en')+' h';
const percent=(value:number)=>Math.round(value)+'%';
const tabWords:Record<Tab,string>={overview:'Overview',learning:'Learning'};
const confidenceWord={sure:'Sure',unsure:'Unsure',guess:'Guess'} as const;
const gradeColors=GRADE_KEYS.map(key=>GRADES[key].colour);

/** Overview and Learning share the hub, with the time log on its own route. */
export function ProgressTabs({current}:{current:Tab|'log'|'life'}){
 const navigation = useOsNavigation();
 if(v12On())return null;
 return <nav className="v7-hub-tabs" aria-label="Progress sections">
  {(['overview','learning'] as const).map(tab=><Link key={tab} to={'/insights'+(tab==='overview'?'':'?tab='+tab)} aria-current={current===tab?'page':undefined}>{tabWords[tab]}</Link>)}
  {navigation&&<Link to="/insights/life" aria-current={current==='life'?'page':undefined}>Life</Link>}
  <Link to="/log" aria-current={current==='log'?'page':undefined}>Log</Link>

 </nav>;
}

function GoalCard({goal,entries,scope,onEdit}:{goal:GoalRecord;entries:StudyEntryRecord[];scope:string;onEdit:()=>void}){
 const view=goalView(goal,goalSavedMinutes(entries,goal,new Date().toISOString()),scope,new Date());
 return <li className="v7-goal">
  <div className="v7-goal-head"><p className="v7-eyebrow">{view.title}</p><Button variant="ghost" small onClick={onEdit}>Edit</Button></div>
  <p className="v7-goal-figure"><strong>{view.done}</strong> of {view.target}</p>
  <span className="v7-goal-meter" role="meter" aria-label={view.title} aria-valuemin={0} aria-valuemax={goal.targetMinutes} aria-valuenow={Math.round(view.fraction*goal.targetMinutes)} aria-valuetext={view.done+' of '+view.target}>
   <span style={{width:view.fraction*100+'%'}}/>{view.pace!==null&&<i style={{left:view.pace*100+'%'}} title="Even pace today"/>}</span>
  <p className="v7-meta">{view.rest}</p>
 </li>;
}
function progressPeriods(range:ProgressRange,now:Date,zone:string){
 const period=currentPeriod(range,now,zone),previous=previousPeriod(period,zone),almanac=almanacPeriod(now,zone);
 return {period,previous,almanac,span:coveringSpan(period,previous,almanac)};
}
function progressStudyQuery(identity:string,span:StudyRange){
 return queryOptions({
  queryKey:['progress-study',identity,span.start,span.end],
  staleTime:30_000,refetchOnMount:'always',enabled:()=>!authSignedOut(),retry:false,
  queryFn:async()=>{
   const [entries,page]=await Promise.all([
    getStudyApi().listStudyEntries(span),getGoalApi().listGoals({limit:10}),
   ]);
   return {entries,goals:page.items};
  },
 });
}
export function warmProgress(cache:QueryClient,identity:string,search:string|undefined,zone:string){
 const range=asRange(new URLSearchParams(search).get('range'));
 const {span}=progressPeriods(range,new Date(),zone);
 return Promise.all([
  cache.prefetchQuery(progressStudyQuery(identity,span)),
  cache.prefetchQuery(insightQuery(insightDays(range))),
 ]);
}
const noEntries:StudyEntryRecord[]=[];
const noGoals:GoalRecord[]=[];

/** One range control for the figures and charts on Overview and Learning. */
export default function ProgressV7(){
 const uiBeta=useSurfaceBeta();
 const studyRepair=useStudyUi();
 const animateRange=useBaseSurfaceMotion(),screens=uiBeta;
 const [params,setParams]=useSearchParams(),settings=useSettings(),subjects=useSubjects(),notify=useToast();
 const tab:Tab=params.get('tab')==='learning'?'learning':'overview';
 const range:ProgressRange=asRange(params.get('range'));
 const zone=ownerZone(settings.data),now=useMemo(()=>new Date(),[]);
 const {period,previous,almanac,span}=useMemo(()=>progressPeriods(range,now,zone),[range,now,zone]);
 const identity=useCalendarIdentity();
 const study=useQuery(progressStudyQuery(identity,span));
 const entries=study.data?.entries??noEntries,goals=study.data?.goals??noGoals;
 const [editing,setEditing]=useState<GoalRecord|null|undefined>(undefined),[details,setDetails]=useState(false);
 const insight=useInsightData(insightDays(range));
 const reads=[settings,subjects,study,insight];
 const status=hubLoadState(reads);
 const failed=status==='error'||(status==='ready'&&reads.some(read=>read.isError));
 function retry(){for(const read of reads)if(read.isError)void read.refetch();}
 const stamp=now.toISOString();
 const summary=useMemo(()=>status==='ready'?effortSummary(entries,period,zone,stamp):null,[status,entries,period,zone,stamp]);
 const before=useMemo(()=>status==='ready'?effortSummary(entries,previous,zone,stamp):null,[status,entries,previous,zone,stamp]);
 const daily=useMemo(()=>status==='ready'&&tab==='overview'?effortSummary(entries,almanac,zone,stamp).daily:[],[status,tab,entries,almanac,zone,stamp]);
 const name=(id:string)=>id==='unassigned'?'No subject':subjects.data?.find(item=>item.id===id)?.name??'Other subject';
 const color=(id:string)=>'var('+subjectToken(kitSubject(name(id)))+')';
 const groups=useMemo(()=>groupDays(period.days,range==='90'||range==='30'?7:1),[period,range]);
 const stacks=useMemo(()=>status==='ready'?stackColumns(entries,groups,zone,stamp):[],[status,entries,groups,zone,stamp]);
 const subjectIds=useMemo(()=>[...new Set(stacks.flatMap(column=>Object.keys(column.bySubject)))],[stacks]);
 const learn=useMemo(()=>{
  if(!insight.data)return null;
  return buildInsights(insight.data,insightDays(range),{timeZone:zone,rolloverHour:settings.data?.rolloverHour??4});
 },[insight.data,range,zone,settings.data?.rolloverHour]);
 const checkpoints=useMemo(()=>{
  const events=insight.data?.checkpointEvents??[];
  const start=Date.parse(period.span.start),end=Date.parse(period.span.end);
  return events.filter(event=>event.kind==='demonstrated'&&Date.parse(event.at)>=start&&Date.parse(event.at)<end);
 },[insight.data,period]);
 const target=Math.round((settings.data?.desiredRetention??.9)*100);
 const calibrationRows=(learn?.calibration??[]).filter(row=>!studyRepair||row.total>0).map(row=>({
  label:confidenceWord[row.confidence]+(row.total?' · '+row.total+' answers':' · no answers'),value:Math.round((row.rate??0)*100),
 }));
 function set(key:'range'|'tab',value:string){const next=new URLSearchParams(params);if(key==='tab'&&value==='overview')next.delete('tab');else next.set(key,value);setParams(next);}
 const chip=summary&&before&&before.minutes>0?changeChip(summary.minutes,before.minutes,range):null;
 const total=summary?.minutes??0;
 const tick=(day:string)=>formatShortDate(day,{zone}).split(' ').slice(1).join(' ');
 const columnLabel=(column:{from:string;to:string})=>column.from===column.to?formatShortDate(column.from,{zone}):formatShortDate(column.from,{zone})+' – '+formatShortDate(column.to,{zone});
 /** N131 · A5′: the weekly summary as a 1200 × 630 notebook-page image (drawn only when asked; the module loads then). */
 async function shareWeek(){
  if(!summary)return;
  try{
   const {shareCard}=await import('../../../ui/v7/shareImage');
   const outcome=await shareCard({kind:'week',minutes:summary.minutes,reviews:learn?.reviews??0,demonstrated:checkpoints.length,
    days:summary.daily.map(day=>day.minutes),range:formatShortDate(period.days[0],{zone})+' – '+formatShortDate(period.days[period.days.length-1],{zone})});
   if(outcome==='saved')notify('Image saved',{tone:'success'});
  }catch{notify('Could not make the image',{tone:'danger'});}
 }
 const hero=<section key={range} className="v7-progress-hero" aria-label="Focused time" data-v7-panel-motion={animateRange?'':undefined} data-motion-opacity={animateRange?'':undefined}>
  {/* N221 (Owner report): the total is the screen's headline, with Your week beside it and one meta line beneath, so
      the chart starts higher. */}
  <div className="v7-progress-figure-row">
   <p className="v7-progress-figure">{formatDuration(total)}</p>
   {isFlagOn('v7Week')&&<Link className="v7-progress-week-link" to="/week">Your week<ChevronRight aria-hidden="true"/></Link>}
  </div>
  <div className="v7-progress-meta-row">
   {/* "Focused · range" stays its own text so it reads (and is found) as the figure's label. */}
   <p className="v7-meta"><span>Focused · {ranges.find(item=>item.value===range)?.label}</span>{!chip&&<span> · {range==='30'?'Your first month':'First in this range'}</span>}</p>
   {chip&&<StatusBadge tone={chip.tone}>{chip.text}</StatusBadge>}
  </div>
  {range==='7'&&summary&&<Button small variant="ghost" onClick={()=>{void shareWeek();}}><Share2 aria-hidden="true"/>Share this week</Button>}
 </section>;
 const nothing=<EmptyMoment art="progress" title="No study time yet" action={{label:'Start focus',to:'/?quick=1'}}/>;
 return <main id="main-content" className="v7-page v7-progress" aria-label="Progress">
  <HubHeader title={tab==='learning'&&isFlagOn('v7Room')?tabWords[tab]:'Progress'} titleFollowsTab={false} extraAction={<MoreActions label="Progress actions" title="Progress" items={[
   {label:'Add a goal',icon:<Plus/>,onClick:()=>setEditing(null)},
   {label:'Progress details',icon:<ChartColumn/>,onClick:()=>setDetails(true)},
   ...(isFlagOn('v7Week')?[{label:'Your week',icon:<CalendarDays/>,onClick:()=>{window.location.hash='/week';}}]:[]),
   ...(range==='7'?[{label:'Share this week',icon:<Share2/>,onClick:()=>{void shareWeek();}}]:[]),
  ]}/>}><ProgressTabs current={tab}/></HubHeader>
  {<Segmented label="Range" options={ranges.map(item=>item.label)} value={ranges.find(item=>item.value===range)!.label} onChange={label=>set('range',ranges.find(item=>item.label===label)!.value)}/>}
  {status==='loading'&&<Skeleton/>}
  {failed&&<div role="alert" className="v7-progress-error"><p>{status==='ready'?'Couldn’t refresh your progress. Showing the last update.':study.isError?'Erratum: your saved study time didn’t load. Try again.':'Erratum: your progress didn’t load. Try again.'}</p><Button onClick={retry}>Retry</Button></div>}
  {status==='ready'&&summary&&tab==='overview'&&total<=0&&nothing}
  {status==='ready'&&summary&&tab==='overview'&&total>0&&<>
   {hero}
   <Chart key={range} animate={animateRange} title={range==='day'?'Focus today':range==='90'?'Focus by week':'Focus by day'} compact kind="bars" format={axis} totalFormat={minutes}
    data={stacks.map((column,index)=>({label:columnLabel(column),
      tickLabel:range==='30'&&index!==0&&index!==stacks.length-1?undefined:tick(column.from),values:[column.minutes]}))} series={[{label:'Focus'}]}/>
   {summary.exactParts.length>0&&<HorizontalBars title="By subject" format={minutes}
    data={summary.exactParts.map(part=>({label:name(part.id),subject:kitSubject(name(part.id)),value:part.minutes,color:color(part.id)}))}/>}
  </>}
  {status==='ready'&&tab==='learning'&&(learn?<>
   {learn.reviews===0?<EmptyMoment title="No reviews yet" action={{label:'Open review',to:'/review'}}/>:<>
   <Chart key={'recall-'+range} animate={animateRange} title="Recall over time" kind="line" target={target} format={percent} data={learn.recallBuckets.filter(bucket=>!studyRepair||bucket.recall!==null).map(bucket=>({label:columnLabel({from:bucket.date,to:bucket.endDate}),tickLabel:tick(bucket.date),values:[bucket.recall==null?0:bucket.recall*100]}))} series={[{label:'Recall'}]}/>
   <Chart key={'reviews-'+range} animate={animateRange} title="Reviews by day" kind="stacked" data={learn.reviewBuckets.map(bucket=>({label:columnLabel({from:bucket.date,to:bucket.endDate}),tickLabel:tick(bucket.date),values:[bucket.again,bucket.hard,bucket.good,bucket.easy]}))}
    series={['Again','Hard','Good','Easy'].map((label,index)=>({label,color:isFlagOn('v7Room')&&index>0?'color-mix(in srgb, var(--v7-role-text-primary) '+[0,30,65,100][index]+'%, var(--v7-role-surface-page))':gradeColors[index]}))}/>
   {screens&&calibrationRows.length>0?<HorizontalBars title="When you said" data={calibrationRows} format={percent} maximum={100}
    summary="Recall by the confidence you selected before answering." seriesLabel="Confidence" valueLabel="Recall"/>:
   <section className="v7-chart" aria-label="When you said"><h2 className="v7-headline">When you said</h2>
    {studyRepair&&!learn.calibration.some(row=>row.total>0)&&<p className="v7-meta">Choose a confidence before revealing an answer to see this summary.</p>}
    {calibrationRows.map(row=><Meter key={row.label} label={row.label} value={row.value} max={100}/>)}
   </section>}
   </>}
   {checkpoints.length>0&&<Chart title="Checkpoints demonstrated" kind="bars" data={groups.map(days=>({label:columnLabel({from:days[0],to:days[days.length-1]}),tickLabel:tick(days[0]),values:[checkpoints.filter(event=>{const day=civilDay(new Date(event.at),zone);return day>=days[0]&&day<=days[days.length-1];}).length]}))} series={[{label:'Demonstrated'}]}/>}
   {learn.minutes>0&&<StatTile label="Tutor sessions" value={formatDuration(learn.minutes)}/>}
  </>:<Skeleton/>)}
  {status==='ready'&&tab==='overview'&&(total>0||goals.length>0)&&<>
   <section id="progress-goals" aria-label="Goals" className="v7-goals">
    <div className="v7-card-heading"><h2 className="v7-learn-h2">Goals</h2><Button small onClick={()=>setEditing(null)}>Add a goal</Button></div>
    {goals.filter(goal=>!goal.archivedAt&&goal.endDate>=period.days[0]).length?<ul>{goals.filter(goal=>!goal.archivedAt&&goal.endDate>=period.days[0]).map(goal=>
     <GoalCard key={goal.id} goal={goal} entries={entries} scope={goal.subjectId?name(goal.subjectId):'All subjects'} onEdit={()=>setEditing(goal)}/>)}</ul>
     :<p className="v7-meta">No goals yet.</p>}
    {goals.some(goal=>goal.endDate<period.days[0])&&<><h3 className="v7-eyebrow">Past goals</h3><ul className="v7-goals-past">{goals.filter(goal=>goal.endDate<period.days[0]).map(goal=>{
     const view=goalView(goal,goalSavedMinutes(entries,goal,stamp),goal.subjectId?name(goal.subjectId):'All subjects',now);
     return <li key={goal.id}><span>{view.title}</span>{view.reached?<StatusBadge tone="success">Reached</StatusBadge>:<span className="v7-meta">{view.rest}</span>}</li>;})}</ul></>}
   </section>
  </>}
  {tab==='overview'&&daily.some(day=>day.minutes>0)&&<Heatmap title="Study almanac" format={minutes}
   data={daily.map(day=>({date:day.day,value:Math.round(day.minutes)}))}/>}
  {v12On()&&tab==='overview'&&<section aria-label="Progress destinations" className="v12-section">
   <ul className="v12-rows">
    {[
     {to:'/insights?tab=learning',label:'Learning',detail:'Recall and reviews'},
     {to:'/insights/life',label:'Life stats',detail:'Sleep, screen time and study'},
     {to:'/log',label:'Time log',detail:'Saved focus sessions'},
    ].map(({to,label,detail})=><li key={to}><Link to={to} className="v12-row" aria-label={label}>
      <span className="v12-row-copy"><span className="v12-row-title">{label}</span><span className="v12-row-sub">{detail}</span></span>
      <span className="v12-row-end" aria-hidden="true"><ChevronRight/></span>
    </Link></li>)}
   </ul>
  </section>}
  <Sheet open={details} onClose={()=>setDetails(false)} title="Progress details">
   {details&&<>
   <div className="v7-progress-stats">
    <StatTile label="Reviews" value={learn?String(learn.reviews):'—'}/>
    <StatTile label="Recall" value={learn?.recall!=null?percent(learn.recall*100):'—'}/>
    <StatTile label="Checkpoints" value={String(checkpoints.length)}/>
   </div>
   {subjectIds.length>0?<Chart title="Time by subject" heading="h3" kind="stacked" format={axis} totalFormat={minutes}
    data={stacks.map(column=>({label:columnLabel(column),tickLabel:tick(column.from),values:subjectIds.map(id=>column.bySubject[id]??0)}))}
    series={subjectIds.map(id=>({label:name(id),color:color(id)}))}/>:<p>No subject time in this range.</p>}
   {summary&&insightSentences({parts:summary.exactParts,total,name,unsure:learn?.calibration.find(row=>row.confidence==='unsure')})
    .map(text=><p key={text} className="v7-progress-insight">{text}</p>)}
   {learn?.calibrationMessage&&<Disclosure label="Confidence details"><p>{learn.calibrationMessage}</p></Disclosure>}
   </>}
  </Sheet>
  {editing!==undefined&&<GoalEditor goal={editing} onClose={()=>setEditing(undefined)} onSaved={()=>{void study.refetch();}}/>}
 </main>;
}
