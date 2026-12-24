import {beforeEach, expect, it, vi} from 'vitest';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import type {DayPlanRecord} from '../../../src/data/day-plans/contract';
import type {ParkedThought} from '../../../src/data/parked-thoughts/contract';
import type {LooseEnd} from '../../../src/features/ritual/v7/closeModel';
import {finishYesterday,leftWords,newTime,sendThought} from '../../../src/features/home/line/leftOver';
import {tomorrowWords} from '../../../src/features/home/line/night';
import {at,dayItems,morning,nextDay,openThoughts,today,zone} from '../../fixtures/line/day';

const mock = vi.hoisted(()=>({
  convertToTask:vi.fn(),reopenThought:vi.fn(),dismissThought:vi.fn(),deleteTask:vi.fn(),
  updateTask:vi.fn(),createTask:vi.fn(),close:vi.fn(),reopenPlan:vi.fn(),updateCalendarBlock:vi.fn(),
}));
vi.mock('../../../src/data/day-plans',()=>({getDayPlanApi:()=>mock}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>mock}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>mock}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>mock}));
vi.mock('../../../src/features/home/v7/todayNeedsYouActions',()=>({todayActionScope:()=>()=>true}));
vi.mock('../../../src/features/ritual/v7/closeModel',async importReal=>({
  ...await importReal<typeof import('../../../src/features/ritual/v7/closeModel')>(),closeDayRecord:mock.close,
}));
const now = Date.parse(morning);
const date = '2026-12-22';
const block = {id:'block',version:1,title:'Analysis',startsAt:at('16:00',date),endsAt:at('16:45',date),status:'planned'} as CalendarBlockRecord;
const thought = {...openThoughts[0], id:'idea',version:9};
const task = {version:3,due:{kind:'date',date}} as TaskRecord;
const ends:LooseEnd[] = [
  {id:block.id,kind:'block',title:block.title,meta:'',block},
  {id:'first',kind:'task',title:'Study',meta:'',task},
  {id:'second',kind:'task',title:'Recall',meta:'',task},
  {id:'third',kind:'task',title:'Read',meta:'',task},
  {id:'idea',kind:'thought',title:'Idea',meta:'',thought:{version:9} as ParkedThought},
];
const yesterday = {plan:null,ends,date,zone,now,blocks:[]};

beforeEach(()=>{
  vi.resetAllMocks();
  mock.updateTask.mockResolvedValue({record:{version:4}});
  mock.updateCalendarBlock.mockResolvedValue({record:{...block,version:2}});
  mock.dismissThought.mockResolvedValue({record:{version:10}});
  mock.createTask.mockResolvedValue({record:{id:'new',version:1}});
  mock.close.mockResolvedValue({id:'plan',version:5});
});

it('names a block, a task or an empty tomorrow',()=>{
  const facts = {items:[],now,zone};
  expect(tomorrowWords({...facts,tomorrow:nextDay})).toBe('Tomorrow opens with analysis at 9.');
  expect(tomorrowWords({...facts,tomorrow:[dayItems[7]]})).toBe('Tomorrow opens with answer the reading project.');
  expect(tomorrowWords(facts)).toBe('Nothing is planned for tomorrow.');
  expect(leftWords([dayItems[2],thought],'Wednesday')?.sub).toBe('Compactness, step 3, and a thought');
});
it('converts once and reopens the original thought using the versions in the conversion receipt',async()=>{
  mock.convertToTask.mockResolvedValue({record:{task:{id:'new',version:6},thought:{version:10}}});
  const undo = await sendThought(thought,true,now,zone);
  expect(mock.convertToTask).toHaveBeenCalledExactlyOnceWith('idea',9,{title:thought.title,body:thought.title,due:{kind:'date',date:'2026-12-24'}});
  await undo();
  expect(mock.deleteTask).toHaveBeenCalledWith('new',6);
  expect(mock.reopenThought).toHaveBeenCalledWith('idea',10);
});
it('moves five loose ends, closes once and reverses the whole operation',async()=>{
  const undo = await finishYesterday(yesterday,true);
  expect(mock.updateTask).toHaveBeenCalledTimes(3);
  expect(mock.updateTask).toHaveBeenCalledWith('first',3,{due:{kind:'date',date:today}});
  expect(mock.updateCalendarBlock).toHaveBeenCalledWith(block.id,1,newTime(block,now,zone,[]));
  expect(mock.dismissThought).not.toHaveBeenCalled();
  expect(mock.close).toHaveBeenCalledOnce();
  await undo();
  expect(mock.reopenPlan).toHaveBeenCalledWith('plan',5);
  expect(mock.updateTask).toHaveBeenLastCalledWith('first',4,{due:task.due});
  expect(mock.updateCalendarBlock).toHaveBeenLastCalledWith(block.id,2,{startsAt:block.startsAt,endsAt:block.endsAt});
});
it('drops, removes dates and cancels with one Undo',async()=>{
  const undo = await finishYesterday(yesterday,false);
  expect(mock.dismissThought).toHaveBeenCalledWith('idea',9);
  expect(mock.updateTask).toHaveBeenCalledWith('first',3,{due:{kind:'none'}});
  expect(mock.updateCalendarBlock).toHaveBeenCalledWith('block',1,{status:'cancelled'});
  await undo();
  expect(mock.reopenThought).toHaveBeenCalledWith('idea',10);
});
it('falls back to a dated task once that hour has passed, and rolls back if closing fails',async()=>{
  expect(newTime(block,now,zone,[{...block,startsAt:at('15:45'),endsAt:at('16:30')}])).toBeUndefined();
  mock.close.mockRejectedValue(Error('changed'));
  await expect(finishYesterday({...yesterday,now:Date.parse(at('17:00'))},true)).rejects.toThrow('changed');
  expect(mock.createTask).toHaveBeenCalledWith(expect.objectContaining({estimateMinutes:45,due:{kind:'date',date:today}}));
  expect(mock.deleteTask).toHaveBeenCalledWith('new',1);
});
it('does not write to a closed or empty day',async()=>{
  await expect(finishYesterday({...yesterday,plan:{status:'closed'} as DayPlanRecord},true)).rejects.toThrow();
  await expect(finishYesterday({...yesterday,ends:[]},true)).rejects.toThrow();
  expect(mock.close).not.toHaveBeenCalled();
});
