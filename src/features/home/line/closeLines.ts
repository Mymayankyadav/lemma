import type {ShoppingItem} from '../../../data/money/contract';
import type {NewTask,TaskPatch,TaskRecord} from '../../../data/tasks/contract';
import type {CalendarBlockPatch,CalendarBlockRecord} from '../../../data/study/contract';
import {clock,initial,length,number} from '../../../ui/line/words';
import {moveDueToDate} from '../../calendar/deadlines/moveDueToDate';
import {blockTomorrow,nextDay,type LooseEnd} from '../../ritual/v7/closeModel';
import {dueDay} from '../../tasks/v7/tasksModel';
import {weekday} from './dayRows';

export type FirstTomorrow={title:string;startsAt?:string;minutes?:number;suggested?:boolean};
export type Results={minutes:number;reviews:number;proofs:number;total:number};
export type Choice='tomorrow'|'task'|'undated'|'drop';
export type CloseRow={key:string;end:LooseEnd;choices:Choice[];choice:Choice;note:string};
export const answers:Record<Choice,string>={tomorrow:'Tomorrow',task:'A task',undated:'No date',drop:'Drop'};

const smallWords=new Set(['buy','get','the','a','an','some','to']);
function terms(line:string) {
  return new Set((line.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)??[])
    .filter(word=>!smallWords.has(word)));
}

export function sameEntry(a:string,b:string){
  const left=terms(a),right=terms(b);
  const [short,long]=left.size<=right.size?[left,right]:[right,left];
  // A single noun must match the whole name. Milk and milk tea are different groceries.
  return short.size>0&&(short.size>1||long.size===1)&&[...short].every(word=>long.has(word));
}

export function onList(end:LooseEnd,tasks:readonly TaskRecord[],shopping:readonly ShoppingItem[],zone:string){
  if(end.kind==='block')return;
  const item=shopping.find(row=>row.status==='needed'&&sameEntry(row.title,end.title));
  const task=tasks.find(row=>(end.kind!=='task'||end.id!==row.id)&&
    (row.status==='backlog'||row.status==='in_progress')&&sameEntry(row.title,end.title));
  if(!item&&!task)return;
  const when=item?.neededOn??(task&&dueDay(task,zone));
  return when?'It’s on '+weekday(when)+'’s list already':'It’s on your list already';
}

export function closingRows(ends:readonly LooseEnd[],tasks:readonly TaskRecord[],shopping:readonly ShoppingItem[],zone:string):CloseRow[]{
  const order={thought:0,task:1,block:2};
  return [...ends].sort((a,b)=>order[a.kind]-order[b.kind]).map(end=>{
    const duplicate=onList(end,tasks,shopping,zone);
    return {key:end.kind+':'+end.id,end,choices:['tomorrow',end.kind==='task'?'undated':'task','drop'],
      choice:duplicate&&end.kind==='thought'?'drop':'tomorrow',
      note:duplicate??(end.kind==='thought'&&end.thought.studyEntryId?'Parked during focus':end.meta)};
  });
}

export function visibleClosing(rows:readonly CloseRow[],expanded:boolean){
  const count=!expanded&&rows.length>6?5:rows.length;
  return {visible:rows.slice(0,count),more:rows.length-count};
}

export function firstTomorrow(blocks:readonly CalendarBlockRecord[],suggestion?:FirstTomorrow):FirstTomorrow|undefined{
  const first=blocks.filter(block=>block.status==='planned'&&block.kind==='study')
    .sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))[0];
  return first?{title:first.title,startsAt:first.startsAt,minutes:Math.round((Date.parse(first.endsAt)-Date.parse(first.startsAt))/60000)}:
    suggestion&&{...suggestion,suggested:true};
}

export function tomorrowWords(first:FirstTomorrow|undefined,zone:string){
  if(!first)return '';
  const name=first.title.charAt(0).toLowerCase()+first.title.slice(1);
  return 'Tomorrow opens with '+name+(first.startsAt?' at '+clock(first.startsAt,{zone,in:'sentence'}):'')+'.';
}

export function closedWords({minutes,reviews,proofs,total}:Results) {
  const cardinal=(n:number)=>number(n,{in:'sentence',through:20});
  const parts=[
    minutes>0?length(minutes)+' of focus':'',
    reviews>0?reviews+(reviews===1?' review':' reviews'):'',
    proofs>0?cardinal(proofs)+(proofs===1?' proof':' proofs')+' you wrote without help':'',
  ].filter(Boolean);
  if(!parts.length)return {first:'A quiet day.',second:'It is closed all the same.'};
  const last=parts.pop()!;
  const first=initial((parts.length?parts.join(', ')+' and ':'')+last)+'.';
  const second=initial(cardinal(total))+(total===1?' thing':' things')+', one line.';
  return {first,second};
}

/** Retry advances from the first unconfirmed answer. No earlier row writes twice. */
export async function settleInOrder(rows:readonly CloseRow[],save:(row:CloseRow)=>Promise<void>){
  for(let index=0;index<rows.length;index++){
    try{await save(rows[index]);}
    catch{return {failed:rows[index],remaining:rows.slice(index)};}
  }
  return {failed:undefined,remaining:[] as CloseRow[]};
}

export type Decision=
  | {kind:'thought';task?:NewTask}
  | {kind:'task';patch:TaskPatch}
  | {kind:'block';patch:CalendarBlockPatch;task?:NewTask};

export function decision(row:CloseRow,date:string,zone:string):Decision{
  const {choice,end}=row;
  if(!row.choices.includes(choice))throw Error('Choose one of the answers for this row.');
  const tomorrow=nextDay(date);
  if(end.kind==='thought'){
    if(choice==='drop')return {kind:'thought'};
    return {kind:'thought',task:{title:Array.from(end.thought.text).slice(0,120).join(''),body:end.thought.text,
      due:choice==='tomorrow'?{kind:'date',date:tomorrow}:{kind:'none'}}};
  }
  if(end.kind==='task'){
    return {kind:'task',patch:choice==='drop'?{status:'cancelled'}:
      {due:choice==='tomorrow'?moveDueToDate(end.task.due,tomorrow,zone):{kind:'none'}}};
  }
  if(choice==='tomorrow')return {kind:'block',patch:blockTomorrow(end.block,zone)};
  const block=end.block;
  const task:NewTask|undefined=choice==='task'&&!block.taskId?{
    title:Array.from(block.title).slice(0,120).join(''),subjectId:block.subjectId,projectId:block.projectId,
    estimateMinutes:Math.max(1,Math.round((Date.parse(block.endsAt)-Date.parse(block.startsAt))/60000)),due:{kind:'none'},
  }:undefined;
  return {kind:'block',patch:{status:'cancelled'},task};
}
