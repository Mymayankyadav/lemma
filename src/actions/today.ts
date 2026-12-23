import {dateOf,length} from '../ui/line/words';
import {readTodayLimit} from './dayLimit';
import type {Part} from './index';
import {parsedAction,type Done,type RunContext} from './types';
import {first,readLength} from './words';

type Limit={minutes:number;date:string};
function todayPage(page:string) {
  const [path,search]=page.split('?');
  const view=new URLSearchParams(search).get('view');
  return path==='/' && (!view || view==='list');
}

export const limitTitle=(minutes:number)=>first(length(minutes,{in:'sentence'}))+' today';
const now=(ctx:RunContext)=>({zone:ctx.zone,clock:ctx.now?.() ?? new Date(),assertCurrent:ctx.assertCurrent});
const refresh=(ctx:RunContext)=>ctx.invalidate?.(['home','calendar','tasks','day-plans','capacity-overrides']);

function limit(rest:boolean) {
  return parsedAction<Limit>({
    name:rest?'Take today off':'A time limit for today',area:'calendar',
    says:rest?['take today off']:['I only have two hours','until 6'],
    class:rest?'own-yes':'one-yes',undo:'tested',offline:'needs',leaves:'account',
    parse(text,c) {
      if (!rest && !todayPage(c.page)) return null;
      const minutes=readTodayLimit(text,{clock:c.now,zone:c.zone});
      if (minutes===null || rest!==(minutes===0)) return null;
      const duration=readLength(text);
      return {values:{minutes,date:c.today},assumed:['date'],
        marks:duration?[{field:'minutes',start:duration.start,end:duration.end}]:[]};
    },
    needs:[{field:'minutes',slot:'minutes',ask:'How long?'},{field:'date',slot:'date',ask:'Which day?'}],
    button:()=>rest?'Take today off':'Set it',tells:values=>rest?'Today is off':limitTitle(values.minutes),
    touches:values=>'capacity:'+values.date,
    async check(values,ctx) {
      const {clock,zone}=now(ctx);
      if (dateOf(clock,zone)!==values.date || (!rest && !todayPage(ctx.getLocation()))) {
        return {ok:false,why:'changed',says:'This changed in the meantime. Look at it?'};
      }
      if (!Number.isInteger(values.minutes) || values.minutes<0 || values.minutes>1440 || rest!==(values.minutes===0)) {
        return {ok:false,why:'not-allowed',says:'Choose a valid study duration.'};
      }
      return {ok:true};
    },
    async run(values,ctx) {
      const {performTodayLimit}=await import('../features/home/line/restDay');
      ctx.assertCurrent();
      const input=now(ctx);
      if (dateOf(input.clock,input.zone)!==values.date) throw Error('The day changed.');
      const effect=await performTodayLimit(values.minutes,input);
      ctx.assertCurrent();
      refresh(ctx);
      return {message:effect.title,detail:effect.detail,preflight:effect.preflight,undo:async()=>{
        await effect.undo();
        refresh(ctx);
      }};
    },
  });
}

export const todayLimit=limit(false);
export const takeTodayOff=limit(true);

/** Only adding or bringing work into the current day can end an existing rest day. */
export function addsToToday(part:Part,today:string,zone:string) {
  switch (part.action) {
    case 'taskAdd':
    case 'blockAdd':
    case 'deadlineAdd':
    case 'timeStudied':
    case 'timerStart': return part.values.date===today;
    case 'taskMove': return part.values.date===today && part.values.task?.due!==today;
    case 'blockMove': return part.values.date===today && !!part.values.block && dateOf(part.values.block.startsAt,zone)!==today;
    default: return false;
  }
}

export async function includeRestChange(done:Done,part:Part,ctx:RunContext):Promise<Done> {
  const input=now(ctx),undoWrite=done.undo;
  if (!undoWrite || ctx.online===false || !addsToToday(part,dateOf(input.clock,input.zone),input.zone)) return done;
  const change=async()=>{
    const {endRestDay}=await import('../features/home/line/restDay');
    ctx.assertCurrent();
    return endRestDay(input);
  };
  const effect=await change().catch(async error=>{
    // Undo the just-created work if its companion write could not be made.
    ctx.assertCurrent();
    await undoWrite();
    throw error;
  });
  if (!effect) return done;
  ctx.assertCurrent();
  refresh(ctx);
  return {...done,preflight:effect.preflight,undo:async()=>{
    // The outer receipt preflights both the day and its override first. A stale
    // work item is refused by its own versioned undo before the day is touched.
    await undoWrite();
    ctx.assertCurrent();
    await effect.undo();
    refresh(ctx);
  }};
}
