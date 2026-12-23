import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read as readLine} from '../../../src/actions/read';
import {mayEnter} from '../../../src/actions/run';
import {taskEvery,taskEveryWords,type TaskEveryValues} from '../../../src/actions/taskEvery';
import {tasksLate,tasksLateWords,type TasksLateValues} from '../../../src/actions/tasksLate';
import type {ReadContext,ReadInput,RunContext} from '../../../src/actions/types';
import * as tasks from '../../../src/data/tasks';
import {createDemoTaskApi,demoTaskKey} from '../../../src/data/tasks/demo';
import * as client from '../../../src/data/live/client';
import {dueDay} from '../../../src/features/tasks/v7/tasksModel';
import {taskEveryLines,tasksLateLines} from './taskLines';

const previous=location.href;
const input:ReadInput={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{}};
const read:ReadContext={page:input.page,now:new Date(input.clock),zone:input.zone,today:'2026-12-23',clock:'09:41',known:{}};
const context:RunContext={getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,now:()=>new Date(input.clock),
  operationId:'07e8f284-c143-4229-b12f-90d610626f21',assertCurrent:vi.fn()};
const every=(line=taskEveryLines[0],c=read)=>taskEvery.parse!(line,c)!.values as TaskEveryValues;
const late=(rows:tasks.TaskRecord[]=[],line=tasksLateLines[0])=>tasksLate.parse!(line,{...read,known:{
  tasks:rows.map(t=>({id:t.id,title:t.title,version:t.version,due:dueDay(t,input.zone)})),
}})!.values as TasksLateValues;
const list=async()=>(await tasks.getTaskApi().listTasks({status:['backlog','in_progress']})).items;
const make=async(title:string,due:tasks.TaskDue)=>(await tasks.getTaskApi().createTask({title,due})).record;
async function overdue() {
  return [await make('Buy graph paper',{kind:'date',date:'2026-12-21'}),
    await make('Return the book',{kind:'date',date:'2026-12-22'}),
    await make('Call the library',{kind:'instant',at:'2026-12-22T04:30:00.000Z'})];
}
beforeEach(()=>{
  sessionStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=lineLook');
  vi.spyOn(tasks,'getTaskApi').mockReturnValue(createDemoTaskApi(true));
});
afterEach(()=>{
  vi.restoreAllMocks();
  history.replaceState({},'',previous);
  sessionStorage.clear();
});

it('reads the forty proposed lines without requiring a lookup',()=>{
  for(const line of taskEveryLines) expect(every(line).title,line).toBeTruthy();
  for(const line of tasksLateLines) expect(late([],line).day,line).toMatch(/^2026-/);
  expect(taskEvery.parse!('I miss every summer',read)).toBeNull();
  expect(tasksLate.parse!('I was late to the lecture',read)).toBeNull();
  expect(taskEvery.parse!('every Sunday',read)?.asks).toEqual(['title']);
});
it('finds the first matching civil day, including clamped month ends, and describes what will repeat',()=>{
  expect(every()).toMatchObject({title:'Call home',weekdays:[7],start:'2026-12-27'});
  expect(taskEveryWords(every(),input)).toMatchObject({title:'Sundays',detail:'Call home, from 27 December'});
  expect(every('every other friday, laundry')).toMatchObject({interval:2,weekdays:[5],start:'2026-12-25'});
  expect(every('every weekday, read',{...read,today:'2026-12-26'})).toMatchObject({freq:'weekdays',start:'2026-12-28'});
  expect(every('the 1st of the month, receipts')).toMatchObject({freq:'monthly',month_day:1,start:'2027-01-01'});
  expect(every('the 31st of the month, notes',{...read,today:'2027-02-21'}).start).toBe('2027-02-28');
  expect(every('every Monday and Friday, laundry until 15 January')).toMatchObject({weekdays:[1,5],until:'2027-01-15'});
  expect(every('har somvar kitaab lautana')).toMatchObject({title:'Kitaab lautana',weekdays:[1]});
});
it('retains a requested time and refuses a date-only save instead of dropping the hour',async()=>{
  const v=every('every Wednesday at 8 am, call home');
  expect(v).toMatchObject({at:'08:00',start:'2026-12-30',title:'Call home'});
  expect(taskEveryWords(v,input).detail).toContain('08:00');
  expect(taskEveryWords(v,input).detail).toContain('can’t keep the time yet');
  expect(mayEnter(readLine('every Wednesday at 8 am, call home',input))).toBe(false);
  expect(await taskEvery.check(v,context)).toMatchObject({ok:false,why:'not-allowed'});
  await expect(taskEvery.run(v,context)).rejects.toThrow(/time/);
  expect(await list()).toHaveLength(0);
});
it('creates one series across retries and removes every unchanged occurrence with one Undo',async()=>{
  const v=every();
  const receipt=await taskEvery.run(v,context);
  expect(receipt.message).toBe('Call home, every Sunday');
  await taskEvery.run(v,context);
  expect((await list()).map(t=>dueDay(t,input.zone)).sort()).toEqual(['2026-12-27','2027-01-03']);
  expect(JSON.parse(sessionStorage.getItem(demoTaskKey(true))!).series).toHaveLength(1);
  await expect(taskEvery.run({...v,title:'Other'},context)).rejects.toThrow(/changed/);
  const keep=await make('Keep me',{kind:'none'});
  await receipt.undo!();
  expect(await list()).toEqual([keep]);
  expect(JSON.parse(sessionStorage.getItem(demoTaskKey(true))!).series).toBeUndefined();
});
it('refuses a stale series Undo after a later edit',async()=>{
  const receipt=await taskEvery.run(every(),context);
  const [first]=await list();
  await tasks.getTaskApi().updateTask(first.id,first.version,{title:'Call family'});
  await expect(receipt.undo!()).rejects.toThrow(/changed/);
  expect(await list()).toHaveLength(2);
});
it('uses the existing live create envelope, stable operation and owner journal Undo',async()=>{
  history.replaceState({},'', '/?demo=0&flags=lineLook');
  const rpc=vi.fn().mockResolvedValueOnce({data:{status:'ok',operationId:context.operationId,
    actionNo:5,changed:[{id:'series',version:1}]}}).mockResolvedValueOnce({data:true});
  const db={rpc,auth:{getUser:vi.fn().mockResolvedValue({data:{user:{id:'owner'}}})}};
  vi.spyOn(client,'liveClient').mockReturnValue(db as unknown as ReturnType<typeof client.liveClient>);
  const result=await taskEvery.run(every('every other friday, laundry'),context);
  expect(rpc).toHaveBeenCalledWith('task_series_command',{p:{
    operationId:context.operationId,resource:'task_series',schemaVersion:1,operation:'create',
    patch:{title:'Laundry',freq:'weekly',interval_n:2,by_weekday:[5],by_monthday:null,start_date:'2026-12-25',until_date:null},
  }});
  await result.undo!();
  expect(rpc).toHaveBeenLastCalledWith('undo_action',{p_user:'owner',p_no:5});
});
it('moves only open tasks whose civil day has ended and preserves their local hour on move and Undo',async()=>{
  const before=await overdue();
  const today=await make('Earlier today',{kind:'instant',at:'2026-12-22T22:00:00Z'});
  const future=await make('After today',{kind:'date',date:'2026-12-24'});
  const completed=await make('Done',{kind:'date',date:'2026-12-20'});
  const api=tasks.getTaskApi();
  await api.updateTask(completed.id,completed.version,{status:'completed'});
  const v=late([...before,today,future]);
  expect(tasksLateWords(v,input)).toMatchObject({title:'Today',detail:'3 late things: Buy graph paper, Return the book, Call the library'});
  expect(await tasksLate.check(v,context)).toEqual({ok:true});
  const done=await tasksLate.run(v,context);
  expect(done.message).toBe('Three moved');
  expect(await api.getTask(before[2].id)).toMatchObject({due:{kind:'instant',at:'2026-12-23T04:30:00.000Z'}});
  expect(await api.getTask(today.id)).toEqual(today);
  expect(await api.getTask(future.id)).toEqual(future);
  expect((await api.getTask(completed.id))?.due).toEqual(completed.due);
  await done.undo!();
  for(const original of before) expect((await api.getTask(original.id))?.due).toEqual(original.due);
});
it('names three tasks then counts the others and refuses all changes if the set grew after review',async()=>{
  const rows=await overdue();
  const before=late(rows);
  for(let i=0;i<4;i++) rows.push(await make('Other '+i,{kind:'date',date:'2026-12-19'}));
  expect(tasksLateWords(late(rows),input).detail).toContain('and 4 more');
  expect(await tasksLate.check(before,context)).toMatchObject({ok:false,why:'changed'});
  await expect(tasksLate.run(before,context)).rejects.toThrow(/changed/);
  expect((await list()).every(row=>row.version===1)).toBe(true);
});
it('preflights every moved task before Undo and refuses the group when one version changed',async()=>{
  const rows=await overdue();
  const done=await tasksLate.run(late(rows,'the late ones to saturday'),context);
  await tasks.getTaskApi().updateTask(rows[0].id,2,{title:'A change'});
  await expect(done.undo!()).rejects.toThrow(/changed/);
  expect((await list()).every(row=>dueDay(row,input.zone)==='2026-12-26')).toBe(true);
});
it('returns Nothing is late without a write or an Undo when there is nothing to move',async()=>{
  const save=vi.spyOn(tasks.getTaskApi(),'updateTask');
  expect(await tasksLate.run(late(),context)).toEqual({message:'Nothing is late.',undo:null});
  expect(save).not.toHaveBeenCalled();
});
