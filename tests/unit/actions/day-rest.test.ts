import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {run,runAll} from '../../../src/actions/run';
import {readCapacityOverrides,setDayCapacity} from '../../../src/data/adaptive/capacity-override';
import {getDayPlanApi,setDayPlanApiForTests} from '../../../src/data/day-plans';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import * as study from '../../../src/data/study';
import * as tasks from '../../../src/data/tasks';
import {readDayPlan} from '../../../src/features/home/readDayPlan';

const previous=location.href;
const date='2026-12-23';
const input={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{}} as const;
const context={getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,now:()=>new Date(input.clock)};
const readWork=()=>read('task finish the proof today',input).parts[0];
const capacity=()=>readCapacityOverrides(date,date);
const work=async()=> (await tasks.getTaskApi().listTasks()).items.map(task=>task.title);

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

async function rest() {
  await getDayPlanApi().createPlan({planDate:date,timeZone:input.zone,ritual:{morning:'ready',restDay:true}});
  await setDayCapacity(date,0);
}

it('undoes an off day with no original plan or capacity override without leaving an empty draft',async()=>{
  expect(await readDayPlan(date)).toBeNull();
  expect(await capacity()).toEqual({});
  const receipt=await run(read('take today off',input).parts[0],{...context,confirmed:true});
  const plan=await readDayPlan(date);
  expect(plan?.ritual.restDay).toBe(true);
  expect(await capacity()).toEqual({[date]:0});
  await receipt.undo!();
  expect(await readDayPlan(date)).toBeNull();
  expect(await getDayPlanApi().getPlan(plan!.id)).toBeNull();
  expect(await capacity()).toEqual({});
});

it('restores the same plan, ritual and zero override when work added to today is undone',async()=>{
  await rest();
  const before=await readDayPlan(date);
  const oldWork=await work();
  const receipt=await run(readWork(),context);
  expect((await readDayPlan(date))?.ritual).toEqual({morning:'ready'});
  expect(await capacity()).toEqual({});
  expect(await work()).toContain('Finish the proof');
  await receipt.undo!();
  expect(await readDayPlan(date)).toMatchObject({id:before!.id,status:before!.status,ritual:before!.ritual});
  expect(await work()).toEqual(oldWork);
  expect(await capacity()).toEqual({[date]:0});
});

it.each(['day','capacity'])('refuses the whole reversal after a newer %s edit',async changed=>{
  await rest();
  const receipt=await runAll([readWork(),read('task solve problem ten tomorrow',input).parts[0]],context);
  expect(receipt.stopped).toBeNull();
  if (changed==='day') {
    const plan=(await readDayPlan(date))!;
    await getDayPlanApi().updatePlan(plan.id,plan.version,{intention:'A different plan'});
  } else await setDayCapacity(date,90);
  const latest={plan:await readDayPlan(date),capacity:await capacity(),work:await work()};
  expect(latest.work).toEqual(expect.arrayContaining(['Finish the proof','Solve problem ten']));
  await expect(receipt.undo!()).rejects.toThrow();
  expect({plan:await readDayPlan(date),capacity:await capacity(),work:await work()}).toEqual(latest);
});

it('keeps the rest day intact for work due tomorrow',async()=>{
  await rest();
  const before=await readDayPlan(date);
  const receipt=await run(read('task solve problem ten tomorrow',input).parts[0],context);
  expect(await readDayPlan(date)).toEqual(before);
  expect(await capacity()).toEqual({[date]:0});
  await receipt.undo!();
  expect(await readDayPlan(date)).toEqual(before);
});
