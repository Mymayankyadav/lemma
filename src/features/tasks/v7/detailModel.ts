import type {TaskRecord,TaskStatus} from '../../../data/tasks/contract';
import type {CalendarDues,DueItem} from '../../calendar/deadlines/DueDayItems';
import {deadlineDay} from '../../calendar/deadlines/DueDayItems';
import {bucketLabels,bucketOf,dueDay,isOverdue,segmentOf,type Bucket,type Segment} from './tasksModel';

export type ShowKind='Tasks'|'Deadlines'|'Practice';
export type DetailSort='Due date'|'Priority'|'My order';
export interface DetailFilters {status:Segment[];show:ShowKind[];sort:DetailSort}
export const defaultDetailFilters:DetailFilters={status:['To do','Doing'],show:['Tasks','Deadlines','Practice'],sort:'Due date'};
export const detailFilterChanged=(filter:DetailFilters)=>filter.sort!=='Due date'||filter.status.length!==2||filter.status.includes('Done')||filter.show.length!==3;
export type DetailItem={type:'task';key:string;value:TaskRecord;date:string|null;overdue:boolean}|(DueItem|{type:'practice';key:string;value:CalendarDues['topics'][number];date:null;overdue:false});
const order:Bucket[]=['overdue','today','week','later','none'];
const priority={high:0,normal:1,low:2};
function taskStatus(item:DetailItem):TaskStatus{return item.type==='task'?item.value.status:'backlog';}
export function detailGroups(tasks:readonly TaskRecord[],dues:CalendarDues,filter:DetailFilters,now:Date,zone:string,match:(item:DetailItem)=>boolean=()=>true){
 const all:DetailItem[]=[];
 if(filter.show.includes('Tasks'))for(const task of tasks){
  if(filter.status.includes(segmentOf(task.status)))all.push({type:'task',key:'task:'+task.id,value:task,date:dueDay(task,zone),overdue:isOverdue(task,now,zone)});
 }
 if(filter.status.includes('To do')){
  if(filter.show.includes('Deadlines'))for(const row of dues.deadlines){
   if(row.status!=='open')continue;
   const date=deadlineDay(row,zone);
   all.push({type:'deadline',key:'deadline:'+row.id,value:row,date,overdue:isOverdue({status:'backlog',due:{kind:'date',date}},now,zone)});
  }
  if(filter.show.includes('Practice'))for(const row of dues.topics){
   if(row.archivedAt!==null)continue;
   const date=row.nextDueDate;
   if(date===null)all.push({type:'practice',key:'practice:'+row.id,value:row,date:null,overdue:false});
   else all.push({type:'practice',key:'practice:'+row.id,value:row,date,overdue:isOverdue({status:'backlog',due:{kind:'date',date}},now,zone)});
  }
 }
 const bucket=(item:DetailItem)=>item.overdue?'overdue':bucketOf({status:taskStatus(item),due:item.date?{kind:'date',date:item.date}:{kind:'none'}},now,zone);
 const compare=(a:DetailItem,b:DetailItem)=>{
  const date=(a.date??'9999-12-31').localeCompare(b.date??'9999-12-31');
  const rank=(item:DetailItem)=>item.type==='task'?priority[item.value.priority]:1;
  const position=(item:DetailItem)=>item.type==='task'?item.value.position:Number.MAX_SAFE_INTEGER;
  return (filter.sort==='Priority'?rank(a)-rank(b):filter.sort==='My order'?position(a)-position(b):date)||date||position(a)-position(b)||a.key.localeCompare(b.key);
 };
 return order.flatMap(key=>{
  const items=all.filter(item=>bucket(item)===key&&match(item)).sort(compare);
  return items.length?[{key,label:bucketLabels[key],items}]:[];
 });
}
