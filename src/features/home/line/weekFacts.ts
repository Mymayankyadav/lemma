import {getApi} from '../../../data';
import {authOwner} from '../../../data/authBoundary';
import {getDayPlanApi} from '../../../data/day-plans';
import {getMode} from '../../../data/mode';
import {getStudyApi} from '../../../data/study';
import type {HomeSummary,InsightData} from '../../../data/types';
import {isFlagOn} from '../../../flags';
import {buildInsights} from '../../../lib/insights';
import {dateOf} from '../../../ui/line/words';
import {effortSummary,periodFor,type EffortPeriod} from '../../progress-v6/model';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {daysApart} from './dayThings';
import {examLine,weekDays,weekLines,type Exam,type Mark,type WeekCounts} from './weekWords';

export type WeekFacts=WeekCounts&{dates:string[];lines:string;exam:string};

export function nearestExam(home:HomeSummary|undefined,now:number,zone:string):Exam|undefined{
  const sitting=home?.exam?.sittings.filter(item=>(item.status==='active'||item.status==='planned')
    &&item.starts_at&&Date.parse(item.starts_at)>now).sort((a,b)=>Date.parse(a.starts_at!)-Date.parse(b.starts_at!))[0];
  if(!sitting?.starts_at||daysApart(dateOf(now,zone),dateOf(sitting.starts_at,zone))>14)return;
  const subject=home?.projects.find(project=>project.id===sitting.project_id)?.subject.id;
  const related=subject?home?.projects.filter(project=>project.subject.id===subject).map(project=>project.id):[];
  return {at:sitting.starts_at,subject,projects:[...new Set([sitting.project_id,...(related??[])])]};
}

type Evidence={
  occurred_at:string;checkpoint_id:string|null;concept_id:string|null;kind:string;
  hint_level:number;novelty:string;outcome:string;level:string;
  checkpoints:{title:string}|null;concepts:{name:string}|null;
};

export function evidenceMarks(rows:readonly Evidence[]){
  const marks:Mark[]=[];
  let proofs=0;
  for(const row of rows){
    const held=row.outcome==='pass'&&row.hint_level===0&&row.novelty!=='seen_solution'&&
      (row.level==='understand'||row.level==='transfer');
    if(held)proofs++;
    const failed=row.kind==='recheck'&&row.outcome==='fail';
    if(!failed&&row.outcome!=='pass')continue;
    const key=row.checkpoint_id?'checkpoint:'+row.checkpoint_id:row.concept_id?'idea:'+row.concept_id:'';
    if(key)marks.push({key,name:row.checkpoints?.title??row.concepts?.name??'',at:row.occurred_at,
      kind:failed?'recheck_fail':held?'unaided':'pass'});
  }
  return {proofs,marks};
}

/** A week needs names for at most two lines. Never read the owner's answer, notes or prompt. */
async function weeklyEvidence(period:EffortPeriod,now:number,home?:HomeSummary,insight?:InsightData){
  const current=todayActionScope(),owner=authOwner();
  if(getMode()==='demo'){
    const events=insight?.checkpointEvents.filter(row=>Date.parse(row.at)>=Date.parse(period.span.start)
      &&Date.parse(row.at)<=now).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))??[];
    const passed=new Set<string>();
    for(const event of events){
      const key=event.projectId+':'+event.checkpointCode;
      if(event.kind!=='recheck_fail'){passed.add(key);continue;}
      if(passed.has(key))continue;
      const project=home?.projects.find(item=>item.id===event.projectId);
      if(!project)continue;
      const point=await getApi().getCheckpoint(project.slug,event.checkpointCode);
      return {proofs:0,marks:[{key,name:point.view.title,at:event.at,kind:event.kind}] as Mark[]};
    }
    return {proofs:0,marks:[] as Mark[]};
  }
  if(!owner)throw Error('Open your week again.');
  const {liveClient}=await import('../../../data/live/client');
  const marks:Mark[]=[];
  let proofs=0;
  for(let from=0;from<25000;from+=500){
    if(!current())throw Error('Open your week again.');
    const page=await liveClient().from('evidence')
      .select('occurred_at,checkpoint_id,concept_id,kind,hint_level,novelty,outcome,level,checkpoints(title),concepts(name)')
      .eq('user_id',owner).gte('occurred_at',period.span.start).lt('occurred_at',period.span.end)
      .lte('occurred_at',new Date(now).toISOString()).is('voided_at',null).is('superseded_by',null)
      .order('occurred_at',{ascending:false}).order('id',{ascending:false}).range(from,from+499)
      .returns<Evidence[]>();
    if(page.error||!page.data||!current())throw Error('The week could not be read.');
    const chunk=evidenceMarks(page.data);
    proofs+=chunk.proofs;marks.push(...chunk.marks);
    if(page.data.length<500)return {proofs,marks};
  }
  throw Error('The whole week could not be read.');
}

export async function readWeek(now:number,zone:string,rolloverHour:number,home?:HomeSummary,insight?:InsightData):Promise<WeekFacts>{
  const current=todayActionScope();
  const period=periodFor('7',new Date(now),zone);
  const dates=period.days;
  const exam=isFlagOn('examMode')?nearestExam(home,now,zone):undefined;
  const study=getStudyApi();
  const [plans,effort,evidence,blocks]=await Promise.all([
    getDayPlanApi().listPlans({from:dates[0],through:dates[6],limit:7}).catch(()=>null),
    study.listStudyEntries(period.span).then(entries=>effortSummary(entries,period,zone,new Date(now).toISOString())).catch(()=>null),
    weeklyEvidence(period,now,home,insight).catch(()=>null),
    exam?study.listCalendarBlocks({start:new Date(now).toISOString(),end:exam.at}).catch(()=>null):[],
  ]);
  if(!current())throw Error('Open the week again.');
  const reviews=insight?buildInsights(insight,7,{timeZone:zone,rolloverHour,now}):null;
  return {
    dates,minutes:effort?.displayMinutes??null,reviews:reviews?.reviews??null,proofs:evidence?.proofs??null,
    days:weekDays(dates,plans?.items??[],effort?.daily??[],reviews?.reviewBuckets??[]),
    lines:weekLines(evidence?.marks??[]),exam:examLine(exam,blocks,now,zone),
  };
}
