import {getApi} from '../../../data';
import {authOwner} from '../../../data/authBoundary';
import {getMode} from '../../../data/mode';
import {getMoneyApi} from '../../../data/money';
import {getThoughtApi,type ParkedThought} from '../../../data/parked-thoughts';
import {getStudyApi} from '../../../data/study';
import {getTaskApi} from '../../../data/tasks';
import {calendarRange} from '../../calendar/model';
import {loadSuggestions} from '../../calendar/v7/suggestions';
import {readTasks} from '../../planner/readTasks';
import {savedDayFocus,savedFocusTouchesOwnerDay} from '../../ritual/model';
import {looseEnds,nextDay} from '../../ritual/v7/closeModel';
import {readDayPlan} from '../readDayPlan';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {closingRows,decision,firstTomorrow,type CloseRow} from './closeLines';
import {readFinished} from './readFinished';
import {refreshReminders} from './restDay';

async function thoughts(){
  const result:ParkedThought[]=[];
  const seen=new Set<string>();
  let cursor:string|null=null;
  for(let i=0;i<10;i++){
    const page=await getThoughtApi().listThoughts({status:['open'],limit:50,cursor});
    result.push(...page.items);
    if(!page.nextCursor)return result;
    if(!page.items.length||seen.has(page.nextCursor))break;
    seen.add(page.nextCursor);cursor=page.nextCursor;
  }
  throw Error('Open the list again.');
}

/** Read only an aggregate count. None of the underlying evidence text belongs on the closed page. */
export async function proofCount(start:string,end:string):Promise<number>{
  const owner=authOwner(),current=todayActionScope();
  if(getMode()!=='live'||!owner)return 0;
  try{
    const {liveClient}=await import('../../../data/live/client');
    if(!current())return 0;
    const {count,error}=await liveClient().from('evidence').select('id',{count:'exact',head:true})
      .eq('user_id',owner).gte('occurred_at',start).lt('occurred_at',end)
      .eq('outcome','pass').eq('hint_level',0).neq('novelty','seen_solution')
      .in('level',['understand','transfer']).is('voided_at',null).is('superseded_by',null);
    return !error&&current()?count??0:0;
  }catch{return 0;}
}

export async function readClosing(date:string,ownerZone:string,money:boolean){
  const current=todayActionScope();
  const check=()=>{if(!current())throw Error('Open this day again.');};
  const plan=await readDayPlan(date);
  check();
  const zone=plan?.timeZone??ownerZone;
  const range=calendarRange(date,zone),tomorrow=nextDay(date);
  const study=getStudyApi(),base=Date.parse(date+'T00:00:00Z');
  const [tasks,parked,blocks,entries,following,reviews,proofs,shopping,finished]=await Promise.all([
    readTasks(),thoughts(),study.listCalendarBlocks(range),
    study.listStudyEntries({start:new Date(base-86400000).toISOString(),end:new Date(base+172800000).toISOString()}),
    study.listCalendarBlocks(calendarRange(tomorrow,zone)).catch(()=>[]),
    getApi().getReviewCountInRange(range.start,range.end).catch(()=>0),proofCount(range.start,range.end),
    money?getMoneyApi().snapshot().then(snapshot=>snapshot.shoppingList??[]).catch(()=>[]):[],
    readFinished(date,zone),
  ]);
  check();
  const ends=looseEnds({date,zone,tasks,blocks,thoughts:parked});
  const rows=closingRows(ends,tasks,shopping,zone);
  const saved=entries.filter(entry=>savedFocusTouchesOwnerDay(entry,date,zone));
  const minutes=Math.round(savedDayFocus(saved,date,zone).total);
  const doneTasks=finished.filter(task=>task.completedAt&&Date.parse(task.completedAt)<Date.parse(range.end)).length;
  const total=rows.length+doneTasks+blocks.filter(block=>block.status==='done').length+Number(reviews>0);
  const first=firstTomorrow(following)??await loadSuggestions(tomorrow,zone).then(next=>{
    const placement=next.result.placements[0];
    const task=next.tasks.find(item=>item.id===placement?.taskId);
    return placement&&task?firstTomorrow([],{title:task.title,startsAt:placement.start,minutes:placement.minutes}):undefined;
  }).catch(()=>undefined);
  check();
  return {plan,zone,tasks,first,rows,results:{minutes,reviews,proofs,total}};
}

/** The same instance lives across retries, including an interrupted conversion of a calendar block. */
export function settlement(date:string,zone:string){
  const current=todayActionScope();
  const check=()=>{if(!current())throw Error('Open the day again.');};
  const operations=new Map<string,string>();
  return async(row:CloseRow)=>{
    check();
    const item=row.end;
    const next=decision(row,date,zone);
    if(next.kind==='thought'&&item.kind==='thought'){
      const api=getThoughtApi();
      if(next.task)await api.convertToTask(item.id,item.thought.version,next.task);
      else await api.dismissThought(item.id,item.thought.version);
    }
    if(next.kind==='task'&&item.kind==='task'){
      await getTaskApi().updateTask(item.id,item.task.version,next.patch);
    }
    if(next.kind==='block'&&item.kind==='block'){
      if(next.task){
        const key=operations.get(item.id)??crypto.randomUUID();
        operations.set(item.id,key);
        const api=getTaskApi();
        const saved=await api.createdTask?.(key);
        check();
        if(!saved)await api.createTask({...next.task,operationId:key});
        check();
      }
      await getStudyApi().updateCalendarBlock(item.id,item.block.version,next.patch);
    }
    check();refreshReminders();
  };
}
