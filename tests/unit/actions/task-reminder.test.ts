import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {run} from '../../../src/actions/run';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import {setDayPlanApiForTests} from '../../../src/data/day-plans';
import * as study from '../../../src/data/study';
import * as tasks from '../../../src/data/tasks';
import {planReminders} from '../../../src/platform/reminders';

const previous=location.href;
const input={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{}} as const;
const context={getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,now:()=>new Date(input.clock)};
const reminder=()=>read('remind me at 5 to call the library',input).parts[0];
const rows=async()=>(await tasks.getTaskApi().listTasks()).items;
const alarms=async()=>planReminders({chosen:await rows(),prefs:{enabled:true},due:0,blocks:[],
  zone:input.zone,clock24h:false,now:Date.parse(input.clock)});

beforeEach(()=>{
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=lineLook');
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(context.now());
  const api=createDemoStudyApi(true);
  vi.spyOn(study,'getStudyApi').mockReturnValue(api);
  vi.spyOn(tasks,'getTaskApi').mockReturnValue(createDemoTaskApi());
  setDayPlanApiForTests(createDemoDayPlanApi(undefined,api));
});
afterEach(()=>{
  setDayPlanApiForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  history.replaceState({},'',previous);
  sessionStorage.clear();
  localStorage.clear();
});

it('creates one timed reminder in the owner zone and removes the task and alarm with one Undo',async()=>{
  const before=await rows();
  const line=reminder();
  expect(line).toMatchObject({action:'taskAdd',values:{remind:true,title:'Call the library',time:'17:00'}});
  const receipt=await run(line,context);
  const task=(await rows()).find(row=>row.title==='Call the library')!;
  expect(task.version).toBe(2);
  expect(Date.parse(task.remindAt!)).toBe(Date.parse('2026-12-23T11:30:00Z'));
  expect(await alarms()).toMatchObject([{taskId:task.id,version:2,at:Date.parse(task.remindAt!)}]);
  await receipt.undo!();
  expect(await rows()).toEqual(before);
  expect(await alarms()).toEqual([]);
});

it('does not turn an ordinary task with a due hour into an alert',async()=>{
  const line=read('task call the library at 5',input).parts[0];
  expect(line).toMatchObject({action:'taskAdd',values:{title:'Call the library',time:'17:00'}});
  await run(line,context);
  expect(await alarms()).toEqual([]);
});

it('resolves a lost reply without a duplicate reminder or a second write',async()=>{
  const api=tasks.getTaskApi(),update=api.updateTaskExtra!;
  const save=vi.spyOn(api,'updateTaskExtra').mockImplementationOnce(async(...args)=>{
    await update(...args);
    throw Error('lost reply');
  });
  const line=reminder();
  const receipt=await run(line,context);
  await run(line,context);
  expect(await alarms()).toHaveLength(1);
  expect(save).toHaveBeenCalledOnce();
  await receipt.undo!();
  expect(await alarms()).toEqual([]);
});

it('compensates an unsuccessful attachment only while the original task is unchanged',async()=>{
  const api=tasks.getTaskApi(),before=await rows();
  vi.spyOn(api,'updateTaskExtra').mockRejectedValueOnce(Error('unavailable'));
  await expect(run(reminder(),context)).rejects.toThrow('unavailable');
  expect(await rows()).toEqual(before);
  vi.spyOn(api,'updateTaskExtra').mockImplementationOnce(async(id,version)=>{
    await api.updateTask(id,version,{title:'A newer name'});
    throw Error('conflict');
  });
  await expect(run(reminder(),context)).rejects.toThrow('conflict');
  expect((await rows()).some(row=>row.title==='A newer name')).toBe(true);
});

it('refuses to erase a reminder edited since the line was logged',async()=>{
  const receipt=await run(reminder(),context);
  const planned=(await alarms())[0];
  await tasks.getTaskApi().updateTaskExtra!(planned.taskId!,planned.version!,{remindAt:'2026-12-24T07:00:00Z'});
  await expect(receipt.undo!()).rejects.toThrow();
  expect(await alarms()).toMatchObject([{taskId:planned.taskId,at:Date.parse('2026-12-24T07:00:00Z')}]);
});

it.each([
  ['before six','2026-12-23T12:30:00Z','2026-12-23T12:00:00Z'],
  ['at six','2026-12-23T12:30:00Z','2026-12-23T12:30:00Z'],
  ['before midnight tomorrow','2026-12-23T18:30:00Z','2026-12-23T18:00:00Z'],
])('attaches the chosen reminder %s to the due task and reverses both',async(phrase,deadline,alarm)=>{
  const before=await rows();
  const part=read('remind me to call the library '+phrase,input).parts[0];
  const receipt=await run(part,context);
  const task=(await rows()).find(row=>row.title==='Call the library')!;
  expect(task.due.kind==='instant'&&Date.parse(task.due.at)).toBe(Date.parse(deadline));
  expect(Date.parse(task.remindAt!)).toBe(Date.parse(alarm));
  await receipt.undo!();
  expect(await rows()).toEqual(before);
});
