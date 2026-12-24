import {isNative} from '../../../platform/native';
import type {ReadInput} from '../../../actions/types';
import {changeTodayCapacity,type CapacityChange} from '../../../data/adaptive/capacity-override';
import {getDayPlanApi,type DayPlanRecord} from '../../../data/day-plans';
import {getStudyApi} from '../../../data/study';
import {dayBounds} from '../../../lib/effort';
import {readTasks} from '../../planner/readTasks';
import {dueDay} from '../../tasks/v7/tasksModel';
import {readDayPlan} from '../readDayPlan';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {weekday} from './dayRows';
import {canMove,moveWithRoom,threeThatMatter} from './threeThatMatter';
export {readTodayLimit} from '../../../actions/dayLimit';
import {dateOf, initial, length, number} from '../../../ui/line/words';
import {dayThings, daysApart, type DayFacts, type DayItem} from './dayThings';

const count=(n:number)=>number(n,{in:'sentence',through:20});
export function restSentence(facts:DayFacts) {
  const review = facts.items.find(i=>i.kind==='cards' && !i.saved && !i.doneAt);
  if(!review) return 'Nothing is waiting either.';
  const distance = facts.exam ? daysApart(dateOf(facts.now,facts.zone),facts.exam.date) : Infinity;
  const due = facts.examCards ?? 0;
  if (!due || distance < 0 || distance > 3) return 'Reviews can wait until tomorrow. It costs you almost nothing.';
  const minutes = facts.examMinutes ?? review.minutes ?? 1;
  return initial(count(due)) + (due === 1 ? ' card is' : ' cards are') + ' for the exam. ' +
    initial(count(minutes)) + (minutes === 1 ? ' minute is' : ' minutes are') + ' enough.';
}

export function oldWords(n:number) {
  if(n <= 0) return;
  const total = initial(count(n));
  return {title:total + (n===1 ? ' thing is' : ' things are') + ' older than a week. ' +
    (n===1 ? 'It' : 'They') + ' can wait without a date.',
    button:n===1?'Let it wait':'Let them wait', receipt:total + (n===1?' waits':' wait') + ' without a date'};
}

type TodayInput=Pick<ReadInput,'clock'|'zone'> & {assertCurrent?:()=>void};
type SavedChange={title:string;detail:string}&CapacityChange;
function guard(input:TodayInput) {
  const current=todayActionScope();
  return ()=>{
    input.assertCurrent?.();
    if(!current())throw Error('Reopen Today.');
  };
}

export function refreshReminders(){
  if(!isNative())return;
  void import('../../../platform/start').then(m=>m.refreshChosenReminders()).catch(()=>{
    // The next native resume recomputes the owner schedule.
  });
}

function reversals(check:()=>void) {
  const steps:CapacityChange[]=[];
  const preflight=async()=>{
    if(!steps.length)throw Error('Already restored.');
    for(const step of steps){check();await step.preflight();}
    check();
  };
  const restore=async()=>{
    while(steps.length){
      check();
      await steps.at(-1)!.undo();
      steps.pop();
    }
    refreshReminders();
  };
  return {
    save:(step:CapacityChange)=>{steps.push(step);check();},
    rollback:restore,
    change:{preflight,undo:async()=>{await preflight();await restore();}},
  };
}

async function markRest(plan:DayPlanRecord|null,day:string,zone:string,rest:boolean,check:()=>void):Promise<CapacityChange>{
  const api=getDayPlanApi();
  if(plan?.status==='closed'||!api.setRestDay)throw Error('Open the day first.');
  const before=plan?.ritual.restDay;
  if(before!==undefined&&typeof before!=='boolean')throw Error('Review this day first.');
  const {record:after,actionNo}=plan ? await api.setRestDay(plan.id,plan.version,rest||null) :
    await api.createPlan({planDate:day,timeZone:zone,ritual:{restDay:true,v7RitualOnly:true}});
  return {
    preflight:async()=>{
      check();
      const latest=await api.getPlan(after.id);
      check();
      if(latest?.version!==after.version)throw Error('The day changed.');
    },
    undo:async()=>{
      check();
      if(plan)await api.setRestDay!(after.id,after.version,before??null);
      else if(api.mode==='demo'&&api.removeDemoRestDraft)await api.removeDemoRestDraft(after.id,after.version);
      else if(api.mode==='live'&&actionNo)await api.undoPlacements(actionNo);
      else throw Error('This plan has no Undo receipt.');
    },
  };
}

/** Runs after a confirmed addition for this day, never on a preview. */
export async function endRestDay(input:TodayInput):Promise<CapacityChange|null>{
  const check=guard(input);
  check();
  const day=dateOf(input.clock,input.zone),plan=await readDayPlan(day);
  check();
  if(plan?.ritual.restDay!==true)return null;
  const changes=reversals(check);
  try {
    changes.save(await markRest(plan,day,input.zone,false,check));
    changes.save(await changeTodayCapacity(day,null));
    refreshReminders();
    return changes.change;
  } catch(error){await changes.rollback();throw error;}
}

/** Keep a single version-bound Undo for the flag, override and all moved work. */
export async function performTodayLimit(minutes:number,input:TodayInput):Promise<SavedChange>{
  if(!Number.isInteger(minutes)||minutes<0||minutes>1440)throw Error('Choose a valid study duration.');
  const check=guard(input);
  check();
  const zone=input.zone,day=dateOf(input.clock,zone),now=new Date(input.clock).getTime();
  const [plan,tasks,blocks]=await Promise.all([readDayPlan(day),readTasks(),
    getStudyApi().listCalendarBlocks(dayBounds(day,zone))]);
  check();
  if(plan?.status==='closed')throw Error('Open the day first.');
  if(minutes===0&&plan?.ritual.restDay===true)throw Error('Today is already off.');
  const items:DayItem[]=tasks.map(task=>({
    kind:'task',key:'task:'+task.id,id:task.id,version:task.version,title:task.title,
    due:dueDay(task,zone)??undefined,at:task.due.kind==='instant'?task.due.at:undefined,minutes:task.estimateMinutes??undefined,
  }));
  for(const b of blocks){
    if(b.status!=='planned')continue;
    items.push({kind:'block',key:'block:'+b.id,id:b.id,title:b.title,study:b.kind==='study',
      version:b.version,tutor:!!b.sessionId,at:b.startsAt,until:b.endsAt,
      minutes:Math.round((Date.parse(b.endsAt)-Date.parse(b.startsAt))/60000)});
  }
  const facts={now,zone,items,capacity:minutes};
  const projection=dayThings(facts);
  const changes=reversals(check);
  try {
    if(minutes===0||plan?.ritual.restDay===true)changes.save(await markRest(plan,day,zone,minutes===0,check));
    changes.save(await changeTodayCapacity(day,minutes));
    if(minutes>0){
      if(plan?.ritual.restDay===true)refreshReminders();
      const n=threeThatMatter(facts,projection).keep.length;
      return {title:initial(length(minutes,{in:'sentence'}))+' today',
        detail:initial(count(n))+(n===1?' thing fits':' things fit'),...changes.change};
    }
    const work=projection.things.filter(canMove);
    let detail='Nothing needs to move';
    if(work.length){
      const result=await moveWithRoom(work,{tasks,blocks,bills:[]},day,zone,check);
      changes.save(result);
      const when=daysApart(day,result.date)===1?'tomorrow':weekday(result.date);
      detail=initial(count(result.moved))+(result.moved===1?' thing goes to ':' things go to ')+when;
    }
    refreshReminders();
    return {title:'Today is off',detail,...changes.change};
  } catch(error){await changes.rollback();throw error;}
}
