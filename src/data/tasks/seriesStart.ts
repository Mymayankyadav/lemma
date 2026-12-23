import {getMode} from '../mode';
import {taskRepeatDates, taskRepeatPatch, type TaskRepeatRule} from './repeatDates';

/** The existing task_series_command creates the series and all currently due
 * occurrences in one journal action. Reuse its receipt even after a lost reply. */
export async function createTaskSeries(title:string,rule:TaskRepeatRule,start:string,today:string,
  operationId:string,assertCurrent:()=>void) {
  const patch={title,...taskRepeatPatch(rule),start_date:start};
  const dates=taskRepeatDates(rule,start,new Date(Date.parse(today)+14*86_400_000).toISOString().slice(0,10));
  if(getMode()==='demo') {
    const {createDemoTaskSeries}=await import('./demo');
    assertCurrent();
    return createDemoTaskSeries(title,rule,start,dates,operationId,assertCurrent);
  }
  const [{liveClient},{owner}]=await Promise.all([import('../live/client'),import('../live/helpers')]);
  assertCurrent();
  const db=liveClient(),user=await owner(db);
  assertCurrent();
  const {data,error}=await db.rpc('task_series_command',{p:{
    operationId,schemaVersion:1,resource:'task_series',operation:'create',patch,
  }});
  assertCurrent();
  if(error || data?.status!=='ok' || data.operationId!==operationId || !Number.isSafeInteger(data.actionNo) ||
    data.actionNo<=0 || !data.changed?.[0]?.id) throw Error('Could not add the repeating task.');
  const actionNo:number=data.actionNo;
  return {actionNo,undo:async()=>{
    assertCurrent();
    if(await owner(db)!==user) throw Error('Your account changed.');
    assertCurrent();
    const restored=await db.rpc('undo_action',{p_user:user,p_no:actionNo});
    assertCurrent();
    if(restored.error) throw Error('The repeating task changed.');
  }};
}
