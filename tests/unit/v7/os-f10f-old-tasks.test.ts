import {describe, expect, it, vi} from 'vitest';
import type {TaskRecord, TaskApi} from '../../../src/data/tasks/contract';
import {clearOldTaskDates,dismissOldTasks,oldTodayTasks,readDismissedOldTasks} from '../../../src/features/home/v7/oldTasks';

const task=(id:string,date:string,status:TaskRecord['status']='backlog'):TaskRecord=>({id,title:id,status,version:2,due:{kind:'date',date},body:'',estimateMinutes:null,priority:'normal',position:0,completedAt:null,createdAt:'',updatedAt:''});
describe('OS-F10F old tasks',()=>{
 it('groups only open tasks more than seven civil days late and persists dismissals by key',()=>{
  const old=task('old','2026-12-06'), edge=task('edge','2026-12-07'), done=task('done','2026-12-01','completed');
  const tasks=[old,edge,done];
  const values=new Map<string,string>();
  const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);}};
  expect(oldTodayTasks(tasks,'2026-12-14','UTC',new Set())).toEqual([old]);
  dismissOldTasks(storage,'owner-a',[old]);
  expect(oldTodayTasks(tasks,'2026-12-14','UTC',readDismissedOldTasks(storage,'owner-a'))).toEqual([]);
  expect(oldTodayTasks(tasks,'2026-12-14','UTC',readDismissedOldTasks(storage,'owner-b'))).toEqual([old]);
 });
 it('clears dates using expected versions and undoes only successful receipts',async()=>{
  const first=task('first','2026-12-01'), second=task('second','2026-12-02');
  const updateTask=vi.fn<TaskApi['updateTask']>().mockResolvedValueOnce({record:{...first,version:3,due:{kind:'none'}}} as Awaited<ReturnType<TaskApi['updateTask']>>).mockRejectedValueOnce(Error('conflict')).mockResolvedValueOnce({record:{...first,version:4}} as Awaited<ReturnType<TaskApi['updateTask']>>);
  const result=await clearOldTaskDates({updateTask},[first,second],()=>true);
  expect(updateTask).toHaveBeenNthCalledWith(1,'first',2,{due:{kind:'none'}});
  expect(updateTask).toHaveBeenNthCalledWith(2,'second',2,{due:{kind:'none'}});
  expect(result.failed).toBe(1);
  expect(await result.undo()).toBe(1);
  expect(updateTask).toHaveBeenNthCalledWith(3,'first',3,{due:first.due});
 });
 it('does not write after the account scope changes',async()=>{
  const updateTask=vi.fn<TaskApi['updateTask']>();
  const result=await clearOldTaskDates({updateTask},[task('old','2026-12-01')],()=>false);
  expect(updateTask).not.toHaveBeenCalled();
  expect(await result.undo()).toBe(0);
 });
});
