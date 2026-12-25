import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {changeTodayCapacity,demoCapacityOverrides} from '../../../src/data/adaptive/capacity-override';
import {setDayPlanApiForTests} from '../../../src/data/day-plans';
import {createDemoDayPlanApi} from '../../../src/data/day-plans/demo';
import {setStudyApiForTests} from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {setTaskApiForTests} from '../../../src/data/tasks';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {dayThings,type DayFacts,type DayItem} from '../../../src/features/home/line/dayThings';
import {canMove,destination,threeThatMatter} from '../../../src/features/home/line/threeThatMatter';
import {closeDayRecord} from '../../../src/features/ritual/v7/closeModel';
import {saveAim} from '../../../src/features/home/line/aims';
import {endRestDay,performTodayLimit} from '../../../src/features/home/line/restDay';

vi.mock('../../../src/data/mode',()=>({getMode:()=> 'demo',getDemoProfile:()=> 'first-use'}));
vi.mock('../../../src/data',()=>({getApi:()=>({getSettings:async()=>({})})}));
const day='2026-12-24',tomorrow='2026-12-25',zone='UTC';
const input={clock:day+'T09:00:00Z',zone};
const tasks=()=>Array.from({length:17},(_,i):DayItem=>({kind:'task',key:String(i),title:'Read '+i,due:day,
  minutes:30,doneAt:i<2?input.clock:undefined}));
const sample=(patch:Partial<DayFacts>={}):DayFacts=>({items:tasks(),zone,now:Date.parse(input.clock),...patch});
const pick=(facts:DayFacts)=>threeThatMatter(facts,dayThings(facts));
let study:ReturnType<typeof createDemoStudyApi>,api:ReturnType<typeof createDemoTaskApi>,plans:ReturnType<typeof createDemoDayPlanApi>;
beforeEach(()=>{
  sessionStorage.clear();
  study=createDemoStudyApi(true);
  api=createDemoTaskApi(false);
  plans=createDemoDayPlanApi();
  setStudyApiForTests(study);setTaskApiForTests(api);setDayPlanApiForTests(plans);
});
afterEach(()=>{setDayPlanApiForTests(null);setTaskApiForTests(null);setStudyApiForTests(null);});

it('selects deterministically by due time, exam step and bedtime, with 12 other tasks to move',()=>{
  const items=tasks();
  items[6].at=day+'T23:00:00Z';
  const facts=sample({items,exam:{subject:'Calculus',date:tomorrow},examStep:'5',bedtime:'11',capacity:250});
  const result=pick(facts);
  expect(result.crowded).toBe(true);
  expect(result.keep.map(i=>i.key)).toEqual(['6','5','sleep']);
  expect(result.move).toHaveLength(13);
  const other=pick({...facts,bedtime:undefined});
  expect(other.keep).toHaveLength(3);
  expect(other.move).toHaveLength(12);
  expect(other).toEqual(pick({...facts,bedtime:undefined}));
  const meeting=dayThings(sample({items:[{key:'a',kind:'block',title:'Meeting',study:false}]})).things[0];
  expect(canMove(meeting)).toBe(false);
  expect(destination([{date:tomorrow,minutes:0},{date:'2026-12-26',minutes:400}],other.move)).toBe('2026-12-26');
});

it('uses the planning window, the available limit, and only nearby exams',()=>{
  const items=tasks().slice(2,6);
  expect(pick(sample({items})).crowded).toBe(false);
  expect(pick(sample({items:tasks().slice(1)})).crowded).toBe(false);
  expect(pick(sample({items:[...tasks().slice(2),...tasks().slice(2,3).map(i=>({...i,key:'x'}))]})).crowded).toBe(true);
  expect(pick(sample({items,windowLeft:119})).crowded).toBe(true);
  expect(pick(sample({items,capacity:120,logged:70})).keep).toHaveLength(1);
  expect(pick(sample({items,behind:4,exam:{date:'2026-12-28',subject:'Art'}})).crowded).toBe(true);
  expect(pick(sample({items,behind:4,exam:{date:'2027-01-12',subject:'Art'}})).crowded).toBe(false);
});

const created=new Set<string>();
async function work(n=4){
  created.clear();
  for(let i=0;i<n;i++){
    const {record}=await api.createTask({title:'Read '+i,due:{kind:'date',date:day},estimateMinutes:40});
    created.add(record.id);
  }
}
const dates=async()=> (await api.listTasks({})).items.filter(t=>created.has(t.id)).map(t=>t.due.kind==='date'?t.due.date:null);

it('sets a two-hour limit for this one day and reverses it',async()=>{
  await work();await changeTodayCapacity(tomorrow,90);
  const saved=await performTodayLimit(120,input);
  expect(saved).toMatchObject({title:'Two hours today',detail:'Three things fit'});
  expect(demoCapacityOverrides()).toEqual({[day]:120,[tomorrow]:90});
  await saved.undo();
  expect(demoCapacityOverrides()).toEqual({[tomorrow]:90});
});

it('records rest as one reversible operation, preserves meetings and all other ritual fields',async()=>{
  await work();
  const {record:prior}=await plans.createPlan({planDate:day,timeZone:zone,ritual:{restDay:false,note:'Read'}});
  await changeTodayCapacity(day,75);
  const event={title:'Meeting',kind:'busy' as const,startsAt:day+'T11:00:00Z',endsAt:day+'T12:00:00Z',timeZone:zone};
  await study.createCalendarBlock(event);
  const saved=await performTodayLimit(0,input);
  expect((await api.listTasks({})).items.filter(t=>!created.has(t.id)).every(t=>t.version===1)).toBe(true);
  expect(saved).toMatchObject({title:'Today is off',detail:'Four things go to tomorrow'});
  expect(await dates()).toEqual(Array(4).fill(tomorrow));
  expect(await study.listCalendarBlocks({start:event.startsAt,end:event.endsAt})).toHaveLength(1);
  expect(demoCapacityOverrides()[day]).toBe(0);
  expect((await plans.getPlan(prior.id))?.ritual).toEqual({restDay:true,note:'Read'});
  await saved.undo();
  expect(await dates()).toEqual(Array(4).fill(day));
  expect(demoCapacityOverrides()[day]).toBe(75);
  expect((await plans.getPlan(prior.id))?.ritual).toEqual(prior.ritual);
  await expect(saved.undo()).rejects.toThrow();
});

it('can end a rest day after an addition and restore it if that addition is undone',async()=>{
  expect(await endRestDay(input)).toBeNull();
  await performTodayLimit(0,input);
  const end=await endRestDay(input);
  expect((await plans.listPlans()).items[0].ritual).toEqual({v7RitualOnly:true});
  expect(demoCapacityOverrides()).toEqual({});
  await end!.undo();
  expect((await plans.listPlans()).items[0].ritual).toEqual({restDay:true,v7RitualOnly:true});
  expect(demoCapacityOverrides()).toEqual({[day]:0});
});

it('preflights all moves so a newer write prevents any partial Undo',async()=>{
  await work(3);
  await changeTodayCapacity(tomorrow,0);
  const saved=await performTodayLimit(0,input);
  const edited=(await api.listTasks({})).items.find(t=>created.has(t.id))!;
  await api.updateTask(edited.id,edited.version,{title:'My changes'});
  await expect(saved.undo()).rejects.toThrow();
  expect(await dates()).toEqual(Array(3).fill('2026-12-26'));
  expect(demoCapacityOverrides()[day]).toBe(0);
});

it('compensates an interrupted move, restoring the previous header and capacity',async()=>{
  await work(2);
  const original=api.updateTask.bind(api);
  vi.spyOn(api,'updateTask').mockImplementationOnce(original).mockRejectedValueOnce(Error('changed'));
  await expect(performTodayLimit(0,input)).rejects.toThrow();
  expect(await dates()).toEqual([day,day]);
  expect((await plans.listPlans()).items).toEqual([]);
  expect(demoCapacityOverrides()).toEqual({});
});

it('removes only the untouched draft it created on a previously unplanned day',async()=>{
  const first=await performTodayLimit(0,input);
  await first.undo();
  expect((await plans.listPlans()).items).toEqual([]);
  const next=await performTodayLimit(0,input);
  const draft=(await plans.listPlans()).items[0];
  await plans.updatePlan(draft.id,draft.version,{intention:'New plan'});
  await expect(next.undo()).rejects.toThrow();
  expect((await plans.getPlan(draft.id))?.intention).toBe('New plan');
});


it.each(['aim','rest'])('keeps new %s plans in draft until the existing close transition and refuses a late Undo',async kind=>{
  const date='2026-11-07',at={clock:date+'T08:00:00Z',zone};
  const receipt=kind==='aim'?await saveAim('Learn a proof',at):await performTodayLimit(0,at);
  const draft=(await plans.listPlans({from:date,through:date})).items[0];
  expect(draft).toMatchObject({status:'draft',version:1,ritual:{v7RitualOnly:true}});
  expect((await plans.listItems(draft.id)).items).toEqual([]);
  const stages:string[]=[];
  const closed=await closeDayRecord(plans,{plan:draft,date,zone,aim:'',first:'',taskIds:[]},plan=>stages.push(plan.status));
  expect(stages).toEqual(['draft','previewed','committed']);
  expect(closed.status).toBe('closed');
  await expect(receipt.undo()).rejects.toThrow();
  expect((await plans.getPlan(draft.id))?.status).toBe('closed');
});
