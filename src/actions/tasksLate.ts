import {number} from '../ui/line/words';
import {parsedAction, type KnownTask, type ReadInput, type RunContext} from './types';
import {dayWords, first, readDay, wall} from './words';

export interface TasksLateValues {
  day:string;
  /** A later refresh must never move a task that was absent from the reading. */
  reviewed:KnownTask[];
}

const changed='The late things changed. Read the line again.';
const nothing='Nothing is late.';

export function tasksLateWords(values:Partial<TasksLateValues>, input:ReadInput) {
  const rows=values.reviewed ?? [], count=rows.length;
  const title=first(dayWords(values.day ?? input.clock,input.clock,input.zone));
  const names=rows.slice(0,3).map(row=>row.title).join(', ');
  const detail=count ? count+' late '+(count===1?'thing':'things')+': '+names+
    (count>3?' and '+(count-3)+' more':'') : nothing;
  return {title,detail,button:count?'Move':'OK'};
}

async function load(values:TasksLateValues, context:RunContext) {
  const [{readTasks},{dueDay}]=await Promise.all([
    import('../features/planner/readTasks'),import('../features/tasks/v7/tasksModel'),
  ]);
  context.assertCurrent();
  const tasks=await readTasks();
  context.assertCurrent();
  const today=wall(context.now?.() ?? new Date(), context.zone).date;
  const late=tasks.filter(task=>{
    const day=dueDay(task,context.zone);
    return day && day<today;
  });
  const before=new Map(values.reviewed.map(row=>[row.id,row]));
  if(values.day<today || before.size!==late.length || before.size!==values.reviewed.length ||
    !late.every(task=>{
      const row=before.get(task.id);
      return row?.version===task.version && row.title===task.title && row.due===dueDay(task,context.zone);
    })) return null;
  return late;
}

export const tasksLate=parsedAction<TasksLateValues>({
  name:'Move the late ones',area:'tasks',says:['move the late ones','the late ones to saturday'],
  class:'one-yes',undo:'tested',leaves:'account',offline:'needs',knows:['tasks'],
  parse(line,c) {
    const date=readDay(line,c);
    const words=(date ? line.slice(0,date.start)+' '+line.slice(date.end) : line)
      .trim().replace(/\s+/g,' ');
    const english=/^(?:(move|shift|push|put|reschedule) )?(?:all )?(?:the )?(?:late|overdue) (?:ones|tasks|things)(?: (?:to|on|for))?$/i.exec(words);
    const hindi=/^(?:saare |sab )?(?:late|overdue) kaam (?:ko )?(?:(?:pe|par) )?(?:kar|daal|shift kar|move kar) do$/i.test(words);
    if(!hindi && (!english || (!english[1] && !date) || (!date && / (to|on|for)$/i.test(words)))) return null;
    const reviewed=(c.known.tasks ?? []).filter(t=>t.due && t.due<c.today).map(t=>({...t}));
    return {values:{day:date?.value ?? c.today,reviewed},
      marks:date?[{field:'day',start:date.start,end:date.end}]:[]};
  },
  touches:()=> 'tasks:late',button:v=>v.reviewed.length?'Move':'OK',
  tells:(v,c)=>v.reviewed.length?first(dayWords(v.day,c.today)):nothing,
  async check(v,c) {
    if(!v.day || !Array.isArray(v.reviewed)) return {ok:false,why:'missing',says:'Read the line again.'};
    if(!await load(v,c)) return {ok:false,why:'changed',says:changed};
    return {ok:true};
  },
  async run(v,c) {
    const {moveTogether}=await import('../features/home/line/threeThatMatter');
    const tasks=await load(v,c);
    if(!tasks) throw Error(changed);
    if(!tasks.length) return {message:nothing,undo:null};
    const items=tasks.map(task=>({kind:'task' as const,key:'task:'+task.id,id:task.id,title:task.title,
      version:task.version,state:'open' as const,tick:true,open:'/tasks'}));
    const receipt=await moveTogether(items,{tasks,blocks:[],bills:[]},v.day,c.zone,[],c.assertCurrent);
    const refresh=()=>{c.assertCurrent();c.invalidate?.(['tasks','home','calendar']);};
    refresh();
    return {message:first(number(receipt.moved,{in:'sentence'}))+' moved',preflight:receipt.preflight,
      undo:async()=>{await receipt.undo();refresh();}};
  },
});
