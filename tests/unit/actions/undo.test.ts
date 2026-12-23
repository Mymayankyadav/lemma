import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {actions,type Action} from '../../../src/actions';
import {run} from '../../../src/actions/run';
import {read} from '../../../src/actions/read';
import {readLastChange} from '../../../src/actions/undoLast';
import * as auth from '../../../src/data/authBoundary';
import type {KnownNames} from '../../../src/actions/types';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createDemoThoughtApi} from '../../../src/data/parked-thoughts/demo';
import {createDemoDeadlineApi} from '../../../src/data/deadlines/demo';
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {createDemoPresetApi} from '../../../src/data/presets/demo';
import * as tasks from '../../../src/data/tasks';
import * as study from '../../../src/data/study';
import * as thoughts from '../../../src/data/parked-thoughts';
import * as dates from '../../../src/data/deadlines';
import * as plans from '../../../src/data/day-plans';
import {readCapacityOverrides} from '../../../src/data/adaptive/capacity-override';
import {readDayPlan} from '../../../src/features/home/readDayPlan';
import * as notes from '../../../src/data/quick-captures';
import * as money from '../../../src/data/money/api';
import * as presets from '../../../src/data/presets';
import * as mode from '../../../src/data/mode';
import * as live from '../../../src/data/live/client';
import * as helpers from '../../../src/data/live/helpers';
import * as pending from '../../../src/features/money/pendingMoneyChanges';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';

const cases = {
  textSize:'bigger text',dayNight:'dark',undoLast:'undo that',
  taskEvery:'every sunday, call home',tasksLate:'move the late ones',
  taskAdd:'task buy fruit tomorrow',taskDone:'graph paper done',taskMove:'graph paper to friday',taskRemove:'delete task graph paper',
  blockAdd:'dentist friday at 4',blockMove:'seminar to 9',blockRemove:'cancel seminar',deadlineAdd:'assignment due Monday',
  todayLimit:'I only have two hours',takeTodayOff:'Take today off',
  morningLength:'shorter tomorrow',todayAim:'One proof, slowly',
  note:'note a useful idea',thought:'later: look up the definition',quietUntil:'quiet for two hours',
  timerStart:'25 min',timerPause:'pause',timerResume:'go on',timeStudied:'studied 40 min yesterday',
  owes:'arjun owes 400',spend:'chai 40 cash',income:'got 2000 from dad',billPaid:'electricity paid',buy:'buy milk',
} satisfies Partial<Record<Action,string>>;
const previous = location.href;
const now = new Date('2026-12-23T11:00:00Z');
const zone = 'Asia/Kolkata';
const range = {start:'2026-12-20T00:00:00Z',end:'2027-01-04T00:00:00Z'};
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook,money,moneySupplies');
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(now);
});
afterEach(() => {
  plans.setDayPlanApiForTests(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--settings-text-size');
  history.replaceState({},'',previous);
  sessionStorage.clear();
  localStorage.clear();
});

/** Independent in-memory live contract. No network or real accounts are involved. */
function records() {
  type Row = Record<string,unknown> & {id:string;version:number};
  const rows = new Map<string,Row>();
  let version = 0;
  const receipt = (record:Row) => ({record:structuredClone(record), actionNo:++version});
  const create = async (values:object) => {
    const row = {id:crypto.randomUUID(),version:1,...values};
    rows.set(row.id,row);
    return receipt(row);
  };
  const current = (id:string,expected:number) => {
    const before = rows.get(id);
    if (!before || before.version !== expected) throw Error('Version changed.');
    return before;
  };
  const update = async (id:string,expected:number,values:object) => {
    const row = {...current(id,expected),...values,version:expected+1};
    rows.set(id,row);
    return receipt(row);
  };
  const remove = async (id:string,expected:number) => {
    const before = current(id,expected);
    rows.delete(id);
    return receipt(before);
  };
  const all = () => [...rows.values()].map(r => structuredClone(r));
  return {create,remove,update,all,get:async (id:string) => structuredClone(rows.get(id) ?? null)};
}
function mockLive(snapshot: ReturnType<typeof moneyScreenFixture>) {
  const t = records(), b = records(), n = records(), p = records(), d = records(), e = records();
  let cancelled: object|undefined;
  const task = {
    mode:'live',listTasks:async () => ({items:t.all(),total:t.all().length,nextCursor:null}),getTask:t.get,
    createTask: (v:object) => t.create({status:'open',...v}),deleteTask:t.remove,updateTask:t.update,
    restoreDeletedTask:async (v:object) => (await t.create(v)).record,
  };
  const session = {
    mode:'live',listCalendarBlocks:async () => b.all(),createCalendarBlock:b.create,updateCalendarBlock:b.update,
    deleteCalendarBlock:async (id:string,version:number) => {const receipt = await b.remove(id,version);cancelled=receipt.record;return receipt;},
    undoCalendarBlockDeletion:async () => {await b.create(cancelled!);},
    listStudyEntries:async () => e.all(),activeStudyEntry:async () => e.all().find(row => row.status==='running'||row.status==='paused') ?? null,
    startStudyEntry:async (v:object) => e.create({...v,status:'running',intervals:[{kind:'focus',end:null}]}),
    createManualStudyEntry:async (v:object) => e.create({...v,status:'saved'}),
    pauseStudyEntry:async (id:string,version:number) => e.update(id,version,{status:'paused'}),
    resumeStudyEntry:async (id:string,version:number) => e.update(id,version,{status:'running'}),
    discardStudyEntry:e.remove,voidStudyEntry:e.remove,
  };
  const capture = {mode:'live',listOpen:async () => ({items:n.all()}),save:async (v:object) => (await n.create(v)).record,
    undoCreate:async (v:{id:string;version:number}) => {await n.remove(v.id,v.version);return 'removed';}};
  const thought = {mode:'live',listThoughts:async () => ({items:p.all()}),createThought:p.create,deleteThought:p.remove};
  const deadline = {mode:'live',listDeadlines:async () => ({items:d.all()}),createDeadline:d.create,deleteDeadline:d.remove};
  const preset = {mode:'live',createPreset:async () => ({record:{id:'focus-preset',version:1}}),archivePreset:vi.fn().mockResolvedValue({})};
  const cash = {mode:'live',snapshot:async () => structuredClone(snapshot),command:async (cmd:import('../../../src/data/money/contract').MoneyCommand) => {
    const id = cmd.target.id;
    if (cmd.resource === 'money_entries') {
      if (cmd.operation === 'create_manual') snapshot.entries.push({...snapshot.entries[0],id,...cmd.patch,status:'posted'});
      else if (cmd.operation === 'reverse') snapshot.entries = snapshot.entries.filter(item => item.id !== id);
      else throw Error('Unsupported ledger command');
    } else if (cmd.resource === 'supply_list_items') {
      if (cmd.operation === 'add') snapshot.shoppingList = [...snapshot.shoppingList ?? [],{id,version:1,status:'needed',title:'Milk',supplyId:String(cmd.patch.itemId),quantity:'1',neededOn:null}];
      else if (cmd.operation === 'remove') snapshot.shoppingList = snapshot.shoppingList?.filter(item => item.id !== id);
      else throw Error('Unsupported shopping command');
    } else throw Error('Unsupported money command');
    return {status:'applied',operationId:cmd.operationId,changed:[{id,resource:cmd.resource,version:1}],actionNo:1};
  }};
  const dayPlans=records(),capacities=records();
  const oldAim = new Map<number, {id:string;version:number;intention:unknown}>();
  const days={
    mode:'live',getPlan:dayPlans.get,
    listPlans:async()=>({items:dayPlans.all(),total:dayPlans.all().length,nextCursor:null}),
    createPlan:(input:object)=>dayPlans.create({status:'draft',ritual:{},...input}),
    setIntention:async(id:string,expected:number,intention:string)=>{
      const plan=await dayPlans.get(id);
      const receipt=await dayPlans.update(id,expected,{intention});
      oldAim.set(receipt.actionNo,{id,version:receipt.record.version,intention:plan?.intention});
      return receipt;
    },
    undoPlacements:async(actionNo:number)=>{
      const prior=oldAim.get(actionNo);
      if (!prior) throw Error('No matching receipt.');
      return dayPlans.update(prior.id,prior.version,{intention:prior.intention});
    },
    setRestDay:async(id:string,expected:number,value:boolean|null)=>{
      const plan=await dayPlans.get(id);
      const ritual={...plan?.ritual as Record<string,unknown>};
      if (value===null) delete ritual.restDay; else ritual.restDay=value;
      return dayPlans.update(id,expected,{ritual});
    },
  };
  vi.spyOn(plans,'getDayPlanApi').mockReturnValue(days as unknown as plans.DayPlanApi);
  vi.spyOn(mode,'getMode').mockReturnValue('live');
  vi.spyOn(tasks,'getTaskApi').mockReturnValue(task as unknown as tasks.TaskApi);
  vi.spyOn(study,'getStudyApi').mockReturnValue(session as unknown as study.StudyApi);
  vi.spyOn(notes,'getQuickCaptureApi').mockReturnValue(capture as unknown as notes.QuickCaptureApi);
  vi.spyOn(thoughts,'getThoughtApi').mockReturnValue(thought as unknown as thoughts.ThoughtApi);
  vi.spyOn(dates,'getDeadlineApi').mockReturnValue(deadline as unknown as dates.DeadlineApi);
  vi.spyOn(money,'getMoneyApi').mockReturnValue(cash as unknown as ReturnType<typeof money.getMoneyApi>);
  vi.spyOn(presets,'getPresetApi').mockReturnValue(preset as unknown as presets.PresetApi);
  vi.spyOn(helpers,'owner').mockResolvedValue('owner');
  let repeating:{id:string;version:number}|undefined;
  let taken:ReturnType<typeof n.all>[number]|undefined;
  const journal={
    select:()=>journal,eq:()=>journal,is:()=>journal,gt:()=>journal,lte:()=>journal,order:()=>journal,limit:()=>journal,
    maybeSingle:async()=>({error:null,data:!taken&&n.all().length?{
      no:71,user_id:'owner',source:'app',tool:null,summary:'A line to take back',created_at:now.toISOString(),
      undoes:null,undone_by:null,action_changes:[{table_name:'quick_captures'}],
    }:null}),
  };
  const db = {
    from:(table:string) => table==='actions'?journal:table!=='capacity_overrides' ? db : {select:()=>({
      eq:(_field:string,date:string)=>({maybeSingle:async()=>({error:null,data:capacities.all().find(row=>row.on_date===date)??null})}),
      gte:(_field:string,from:string)=>({lte:async(_key:string,to:string)=>({error:null,
        data:capacities.all().filter(row=>typeof row.on_date==='string' && row.on_date>=from && row.on_date<=to)})}),
    })},
    select:() => db,eq:() => db,maybeSingle:async () => ({data:null,error:null}),
    rpc:async (name:string,query:{p_no?:number;p?:{operationId:string;operation:string;target:{id:string};expectedVersion:number;patch:{until:string;title?:string;start_date?:string}}}) => {
      if(name==='undo_action'&&query.p_no===71){
        taken=n.all()[0];
        await n.remove(taken.id,taken.version);
        return {data:{undone:71,as:72},error:null};
      }
      if(name==='undo_action'&&query.p_no===72&&taken){
        await n.create(taken);taken=undefined;
        return {data:{undone:72,as:73},error:null};
      }
      if(name==='task_series_command'){
        const {operationId,patch}=query.p!;
        expect(patch).toMatchObject({title:'Call home',start_date:'2026-12-27'});
        repeating=(await t.create({title:patch.title,status:'backlog',due:{kind:'date',date:patch.start_date},seriesId:operationId})).record;
        return {data:{status:'ok',actionNo:2,operationId,changed:[{id:operationId}]},error:null};
      }
      if(name==='undo_action'&&query.p_no===2&&repeating){
        await t.remove(repeating.id,repeating.version);
        repeating=undefined;
        return {data:{status:'ok'},error:null};
      }
      if (name==='adaptive_facts_command') {
        const {operation,target:{id},expectedVersion,patch}=query.p!;
        const receipt=operation==='create' ? await capacities.create({id,...patch}) :
          operation==='delete' ? await capacities.remove(id,expectedVersion) : await capacities.update(id,expectedVersion,patch);
        return {data:{status:'ok',changed:[{id,version:receipt.record.version+(operation==='delete'?1:0)}]},error:null};
      }
      if (name === 'notify_command') sessionStorage.setItem('hold',query.p!.patch.until);
      else if (name === 'undo_action') sessionStorage.removeItem('hold');
      else throw Error('Unknown operation');
      return {data:{status:'ok',actionNo:1},error:null};
    },
  };
  vi.spyOn(live,'liveClient').mockReturnValue(db as unknown as ReturnType<typeof live.liveClient>);
  vi.spyOn(pending,'stageMoneyChange').mockImplementation(async input => {
    localStorage.setItem('lemma.money.pending-change.one',input.commands[0].resource);
    return {...input,id:'one',scope:'owner',deadline:Date.now()+5000,status:'waiting'};
  });
  vi.spyOn(pending,'cancelPendingMoneyChange').mockImplementation(async id => {
    localStorage.removeItem('lemma.money.pending-change.'+id);return true;
  });
}

async function setup(mock:boolean,action:string) {
  if(action==='textSize'||action==='dayNight')vi.stubGlobal('matchMedia',(media:string)=>Object.assign(new EventTarget(),{media,matches:false}));
  const snapshot = moneyScreenFixture();
  // The screen fixture predates this simulated day. Bring its opening balances forward using its postings.
  const postings = snapshot.entries.filter(e => e.status !== 'draft' && e.valueOn <= '2026-12-23').flatMap(e => e.postings);
  for (const row of snapshot.accounts) {
    row.balanceMinor = postings.filter(p => p.accountId === row.id).reduce((total,p) => total+p.amountMinor,0);
    row.availableMinor = row.kind === 'credit_card' ? null : row.balanceMinor;
  }
  const account = snapshot.accounts.find(row => row.kind === 'cash')!;
  account.label = 'Cash';
  if(action==='owes')snapshot.accounts.push({...account,id:crypto.randomUUID(),label:'Owed to me',kind:'receivable',
    balanceMinor:0,availableMinor:0,includeInAvailable:false,archived:false,version:1});
  const bill = snapshot.obligations.find(row => row.status === 'scheduled')!;
  bill.label = 'Electricity';
  const supply = snapshot.supplies.find(row => !row.archived)!;
  supply.label = 'Milk';
  if (mock) mockLive(snapshot);
  else {
    vi.spyOn(tasks,'getTaskApi').mockReturnValue(createDemoTaskApi());
    vi.spyOn(study,'getStudyApi').mockReturnValue(createDemoStudyApi(true));
    vi.spyOn(notes,'getQuickCaptureApi').mockReturnValue(createDemoQuickCaptureApi());
    vi.spyOn(thoughts,'getThoughtApi').mockReturnValue(createDemoThoughtApi());
    vi.spyOn(dates,'getDeadlineApi').mockReturnValue(createDemoDeadlineApi());
    vi.spyOn(presets,'getPresetApi').mockReturnValue(createDemoPresetApi());
    vi.spyOn(money,'getMoneyApi').mockReturnValue(createDemoMoneyApi({storage:{getItem:() => JSON.stringify({state:snapshot}),setItem:() => {}}}));
  }
  const checkingDay=action==='todayLimit' || action==='takeTodayOff' || action==='todayAim';
  const today='2026-12-23';
  if (checkingDay) await plans.getDayPlanApi().createPlan({planDate:today,timeZone:zone,
    ritual:{morning:'already planned'},intention:action==='todayAim'?'':'Study topology'});
  const studyApi = study.getStudyApi(), tasksApi = tasks.getTaskApi();
  const due=action==='tasksLate'?'2026-12-22':'2026-12-24';
  const {record:task} = await tasksApi.createTask({title:'Graph paper',due:{kind:'date',date:due}});
  const {record:block} = await studyApi.createCalendarBlock({title:'Seminar',startsAt:'2026-12-25T14:30:00Z',endsAt:'2026-12-25T15:30:00Z',timeZone:zone,kind:'busy'});
  if (action === 'timerPause' || action === 'timerResume') {
    vi.setSystemTime(now.getTime()-60_000);
    const {record} = await studyApi.startStudyEntry({source:'timer',intent:'Practice'});
    vi.setSystemTime(now.getTime()-30_000);
    if (action === 'timerResume') await studyApi.pauseStudyEntry(record.id,record.version);
    vi.setSystemTime(now);
  }
  const active = await studyApi.activeStudyEntry();
  const known:KnownNames = {
    tasks:[{id:task.id,title:task.title,version:task.version,due}],blocks:[block],
    money:{enabled:true,locked:false,supplies:true},accounts:action==='owes'?[snapshot.accounts.at(-1)!]:[account],bills:[bill],supplies:[supply],
    timer:active ? {id:active.id,version:active.version,status:active.status==='running'?'running':'paused',title:active.intent} : null,
  };
  if(action==='undoLast'){
    if(mock)vi.spyOn(auth,'authOwner').mockReturnValue('owner');
    const previous=read('note A line to take back',{page:'/',clock:now,zone,source:'typed',known}).parts[0];
    await run(previous,{getLocation:()=> '/',navigate:vi.fn(),zone,now:()=>now,confirmed:true});
    known.lastChange=await readLastChange(now);
    expect(known.lastChange?.title).toBe(mock?'A line to take back':'Kept as a note');
  }
  /** Compare every owner-visible field touched by the command, excluding versions, tombstones and journal metadata. */
  const state = async () => {
    const ledger = await money.getMoneyApi().snapshot();
    const plan=checkingDay ? await readDayPlan(today) : null;
    return {
      appearance:JSON.parse(localStorage.getItem('lemma.v8.appearance')??'{}'),
      morning:localStorage.getItem('lemma.android.morningLines'),
      day:plan && [plan.id,plan.status,plan.intention,plan.ritual,await readCapacityOverrides(today,today)],
      tasks:(await tasksApi.listTasks()).items.map(t => [t.id,t.title,t.status,t.due]),
      blocks:(await studyApi.listCalendarBlocks(range)).map(b => [b.id,b.title,b.startsAt,b.endsAt,b.timeZone]),
      deadlines:(await dates.getDeadlineApi().listDeadlines()).items.map(d => [d.title,d.due]),
      study:(await studyApi.listStudyEntries(range)).filter(e => e.status !== 'discarded').map(e => [e.intent,e.status]),
      notes:(await notes.getQuickCaptureApi().listOpen()).items.map(n => n.body),
      thoughts:(await thoughts.getThoughtApi().listThoughts()).items.map(t => t.text),
      hold:sessionStorage.getItem(mock ? 'hold' : 'lemma.quiet.first-use'),
      balances:ledger.accounts.map(row => [row.id,row.balanceMinor,row.availableMinor]),
      entries:ledger.entries.filter(e => e.status === 'posted' && !(e.kind === 'reversal' && ledger.entries.some(original =>
        original.id === e.reversesEntryId && original.status === 'reversed' &&
        original.accountId === e.accountId && original.amountMinor === -e.amountMinor))).map(e => [e.id,e.accountId,e.amountMinor,e.valueOn]),
      shopping:ledger.shoppingList?.filter(s => s.status === 'needed').map(s => [s.id,s.supplyId,s.quantity]) ?? [],
      pending:Object.keys(localStorage).filter(key => key.startsWith('lemma.money.pending-change.')),
    };
  };
  return {known,state};
}

it('enumerates all one-yes changes, deletions and every tested reversal', () => {
  const required = Object.entries(actions).filter(([key,a]) => a.class==='one-yes'||a.undo==='tested'||['blockRemove','taskRemove'].includes(key));
  expect(required.map(([key]) => key).sort()).toEqual(Object.keys(cases).sort());
  expect(required.filter(([,spec]) => spec.undo !== 'tested')).toEqual([]);
});
for (const mock of [false,true]) describe(mock ? 'live contract mock' : 'demo records', () => {
  for (const [action,line] of Object.entries(cases)) it('restores '+action,async () => {
    const {known,state} = await setup(mock,action);
    const before = await state();
    const page=action==='todayAim'?'/?view=aim':action==='morningLength'?'/?view=morning':'/';
    const part = read(line,{page,clock:now,zone,source:'typed',known}).parts[0];
    expect(part?.action).toBe(action);
    const result = await run(part,{getLocation:() => page,navigate:vi.fn(),zone,now:() => now,moneyLocked:false,confirmed:true,deleteConfirmed:true});
    expect(result.undo).toBeTypeOf('function');
    expect(JSON.stringify(await state()) !== JSON.stringify(before)).toBe(true);
    const ledgerEntry = !mock && (action === 'spend' || action === 'income' || action === 'owes');
    const original = ledgerEntry ? (await money.getMoneyApi().snapshot()).entries.find(e => e.id === result.id) : null;
    if (ledgerEntry) expect(original?.status).toBe('posted');
    vi.setSystemTime(now.getTime()+4999);
    await result.undo!();
    if (original) {
      const ledger = await money.getMoneyApi().snapshot();
      expect(ledger.entries.find(e => e.id === original.id)?.status).toBe('reversed');
      const reverse = ledger.entries.filter(e => e.reversesEntryId === original.id);
      expect(reverse).toHaveLength(1);
      expect(reverse[0]).toMatchObject({kind:'reversal',status:'posted',accountId:original.accountId,amountMinor:-original.amountMinor});
      expect(reverse[0].postings.map(p => [p.accountId,p.bucket,p.amountMinor])).toEqual(
        original.postings.map(p => [p.accountId,p.bucket,-p.amountMinor]));
    }
    const restored = await state();
    expect(Object.keys(before).filter(field => JSON.stringify(Reflect.get(restored,field)) !== JSON.stringify(Reflect.get(before,field)))).toEqual([]);
    expect(JSON.stringify(restored) === JSON.stringify(before)).toBe(true);
  });
});

for (const action of ['spend','income','buy','billPaid','owes'] as const) it('opens '+action+' at receipt expiry and disallows stale Undo', async () => {
  const {known,state} = await setup(true,action);
  const navigate = vi.fn();
  const part = read(cases[action],{page:'/',clock:now,zone,source:'typed',known}).parts[0];
  const result = await run(part,{getLocation:() => '/',navigate,zone,moneyLocked:false});
  const applied = JSON.stringify(await state());
  expect(result.undoUntil).toBe(now.getTime()+5000);
  vi.setSystemTime(now.getTime()+5000);
  await expect(result.undo!()).rejects.toMatchObject({why:'changed'});
  expect(JSON.stringify(await state()) === applied).toBe(true);
  result.open!();
  if (action === 'billPaid') expect(navigate).toHaveBeenCalledWith('/money/bills',{state:{lineBillId:known.bills![0].id}});
  else if (action === 'buy') expect(navigate).toHaveBeenCalledWith('/money/supplies/list');
  else expect(navigate).toHaveBeenCalledWith('/money/spend/e/'+result.id);
});

for(const [line,kind,amount] of [['arjun owes 400','receivable',40000],['i owe meera 150','payable',-15000]] as const)
  it('creates a new '+kind+' once, posts the signed amount, then reverses and archives it',async()=>{
    const {known}=await setup(false,'spend');
    const api=money.getMoneyApi();
    const previous=(await api.snapshot()).accounts.filter(row=>!row.archived).map(row=>row.id);
    const part=read(line,{page:'/',clock:now,zone,source:'typed',known}).parts[0];
    expect(part.action).toBe('owes');
    const result=await run(part,{getLocation:()=>'/',navigate:vi.fn(),moneyLocked:false,zone});
    const ledger=await api.snapshot();
    const fresh=ledger.accounts.filter(row=>!previous.includes(row.id)&&!row.archived);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({kind,balanceMinor:amount,includeInAvailable:false});
    expect(ledger.entries.find(row=>row.id===result.id)).toMatchObject({accountId:fresh[0].id,amountMinor:amount});
    await result.undo!();
    const after=await api.snapshot();
    expect(after.entries.find(row=>row.id===result.id)?.status).toBe('reversed');
    expect(after.accounts.filter(row=>!row.archived).map(row=>row.id)).toEqual(previous);
    expect(after.accounts.find(row=>row.id===fresh[0].id)).toMatchObject({archived:true,balanceMinor:0});
  });

it('records a manual balance as evidence alone, after explicit confirmation, with no Undo',async()=>{
  const {known}=await setup(false,'spend');
  const api=money.getMoneyApi();
  const command=vi.spyOn(api,'command');
  const part=read('cash has 22,720',{page:'/',clock:now,zone,source:'typed',known}).parts[0];
  expect(part.action).toBe('balance');
  const context={getLocation:()=>'/',navigate:vi.fn(),moneyLocked:false,zone,now:()=>now};
  await expect(run(part,context)).rejects.toMatchObject({why:'not-allowed'});
  expect(command).not.toHaveBeenCalled();
  const before=await api.snapshot();
  const result=await run(part,{...context,confirmed:true});
  expect(result.undo).toBeNull();
  expect(command).toHaveBeenCalledWith(expect.objectContaining({
    resource:'money_accounts',operation:'observe_balance',
    patch:{ledgerMinor:2272000,source:'manual',asOf:now.toISOString()},
  }));
  const after=await api.snapshot();
  expect(after.entries).toEqual(before.entries);
  expect(after.evidence.length).toBe(before.evidence.length+1);
});

for(const action of ['note','thought'] as const)it('refreshes the notebook on '+action+' save and reversal',async()=>{
  const {known}=await setup(false,action);
  const {NOTES_CHANGED}=await import('../../../src/features/search/line/noteReadings');
  const changed=vi.fn();
  window.addEventListener(NOTES_CHANGED,changed);
  try {
    const part=read(cases[action],{page:'/more/notebook',clock:now,zone,source:'typed',known}).parts[0];
    const receipt=await run(part,{getLocation:()=>'/more/notebook',navigate:vi.fn(),zone,now:()=>now,confirmed:true});
    expect(changed).toHaveBeenCalledOnce();
    await receipt.undo!();
    expect(changed).toHaveBeenCalledTimes(2);
  }finally{
    window.removeEventListener(NOTES_CHANGED,changed);
  }
});
