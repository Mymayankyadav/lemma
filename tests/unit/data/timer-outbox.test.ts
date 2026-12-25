import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {deviceLineTimers,LINE_TIMER_CHANGED,nativeTimerState} from '../../../src/platform/timer';
import {publishDeviceSessionChange} from '../../../src/data/deviceSession';
import {timedPhase} from '../../../src/data/study/phase';
import {emptyStudyApi,type NewManualStudyEntry,type StudyEntryRecord} from '../../../src/data/study/contract';
import type {PendingTimerAction} from '../../../src/platform/bridge';

type Store=NonNullable<Parameters<typeof deviceLineTimers>[0]>;
type Sealed=NonNullable<Awaited<ReturnType<Store['get']>>>;
const beginning=Date.parse('2026-12-23T09:30:00.000Z');
const minute=60_000;
const uuid=(index:number)=>'22345678-a210-4e4f-961e-'+String(index).padStart(12,'0');
const iso=(minutes:number)=>new Date(beginning+minutes*minute).toISOString();
const start={operationId:uuid(1),source:'timer' as const,intent:'Limits',subjectId:uuid(50)};

function fixture(){
  let now=beginning,binding:{owner:string;key:string}|null={owner:'one',key:'one:first'},cut=false;
  const data=new Map<string,Sealed>();
  const storage:Store={get:async id=>data.get(id),replace:async(id,row)=>{if(row)data.set(id,row);else data.delete(id);}};
  const received=new Map<string,StudyEntryRecord>();
  const writes:NewManualStudyEntry[]=[];
  const api=emptyStudyApi('demo');
  api.createManualStudyEntry=vi.fn(async(input:NewManualStudyEntry)=>{
    let record=received.get(input.operationId!);
    if(!record){
      writes.push(structuredClone(input));
      record={...input,id:uuid(100+writes.length),source:'manual',status:'saved',reflection:input.reflection??null,
        rating:input.rating??null,version:1,createdAt:input.intervals[0].start,updatedAt:input.intervals.at(-1)!.end,
        savedAt:input.intervals.at(-1)!.end,intervals:input.intervals.map((interval,index)=>({...interval,id:uuid(200+index)}))};
      received.set(input.operationId!,record);
    }
    if(cut){cut=false;throw Error('Lost response after save');}
    return {record,actionNo:null};
  });
  api.listStudyEntries=vi.fn(async()=>[...received.values()]);
  return {data,writes,api,received,load:()=>deviceLineTimers(storage,()=>binding,()=>now,()=>api),
    advance(minutes:number){now+=minutes*minute;},cutReply(){cut=true;},
    change(owner:string|null,session='first'){binding=owner?{owner,key:owner+':'+session}:null;}};
}
function nativeQueue(actions:PendingTimerAction[],cut=false){
  let pending=[...actions];
  return {pending:()=>pending,timerPendingActions:vi.fn(async()=>({actions:[...pending]})),
    timerAckActions:vi.fn(async({ids}:{ids:string[]})=>{
      if(cut){cut=false;throw Error('Ack was interrupted');}
      pending=pending.filter(action=>!ids.includes(action.id));
    })};
}
beforeEach(()=>vi.stubGlobal('crypto',webcrypto));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

it('keeps 25 offline minutes across restart and sends the original start id after a cut response',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);
  f.advance(25);
  expect(nativeTimerState(await f.load().readLineTimer(),beginning+25*minute)?.focusedMs).toBe(25*minute);
  await f.load().changeLineTimer('save');
  f.cutReply();
  await expect(f.load().replayLineTimers(vi.fn())).rejects.toThrow('Lost response');
  expect(f.writes).toHaveLength(1);
  expect(await f.load().readLineTimer()).toBeNull();
  expect(await f.load().listLineTimers()).toHaveLength(1);
  expect(await f.load().replayLineTimers(vi.fn())).toEqual({saved:1,finish:false});
  expect(f.writes).toEqual([{operationId:start.operationId,intent:'Limits',subjectId:uuid(50),reflection:null,rating:null,
    intervals:[{kind:'focus',start:iso(0),end:iso(25)}]}]);
  expect(vi.mocked(f.api.createManualStudyEntry).mock.calls.map(([input])=>input.operationId)).toEqual([start.operationId,start.operationId]);
  expect(f.received.size).toBe(1);
  expect(await f.load().listLineTimers()).toEqual([]);
});

it('preserves paused gaps and breaks instead of converting wall time into focused time',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);
  f.advance(5);await queue.changeLineTimer('pause');
  f.advance(10);await queue.changeLineTimer('resume');
  f.advance(10);await queue.changeLineTimer('break');
  f.advance(5);await queue.changeLineTimer('resume');
  f.advance(10);await queue.changeLineTimer('save',undefined,{reflection:'Keep the worked example',rating:4});
  await queue.replayLineTimers(vi.fn());
  expect(f.writes[0]).toMatchObject({reflection:'Keep the worked example',rating:4,intervals:[
    {kind:'focus',start:iso(0),end:iso(5)},
    {kind:'focus',start:iso(15),end:iso(25)},
    {kind:'break',start:iso(25),end:iso(30)},
    {kind:'focus',start:iso(30),end:iso(40)},
  ]});
});

it('does not end a running or paused timer just because a connection returns',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(25);
  expect(await queue.replayLineTimers(vi.fn())).toEqual({saved:0,finish:false});
  expect(await queue.readLineTimer()).toMatchObject({status:'running',intervals:[{end:null}]});
  await queue.changeLineTimer('pause');
  await f.load().replayLineTimers(vi.fn());
  expect(await queue.readLineTimer()).toMatchObject({status:'paused'});
  expect(f.api.createManualStudyEntry).not.toHaveBeenCalled();
});

it('keeps both overlapping entries and keeps the review after reload until Keep both',async()=>{
  const f=fixture(),queue=f.load(),review=vi.fn();
  const local=await queue.startOfflineTimer(start);f.advance(25);await queue.changeLineTimer('save');
  const other:StudyEntryRecord={...local,id:uuid(9),status:'saved',savedAt:iso(20),
    intervals:[{id:uuid(10),kind:'focus',start:iso(11),end:iso(20)}]};
  f.received.set(uuid(9),other);
  await queue.replayLineTimers(review);
  expect(review).toHaveBeenCalledWith({operationId:uuid(1),localEntryId:uuid(1),savedEntryId:uuid(101),
    otherEntryIds:[uuid(9)],startedAt:iso(11),endedAt:iso(20)});
  expect((await f.load().listLineTimers())[0].review).toEqual(review.mock.calls[0][0]);
  await f.load().replayLineTimers(review);
  expect(f.api.createManualStudyEntry).toHaveBeenCalledOnce();
  await f.load().keepLineTimers(uuid(1));
  expect(await queue.listLineTimers()).toEqual([]);
  expect([...f.received.values()]).toHaveLength(2);
  expect(f.received.get(uuid(9))).toEqual(other);
});

it('does not ask about adjacent, voided or break-only intervals',async()=>{
  const f=fixture(),queue=f.load(),review=vi.fn();
  const local=await queue.startOfflineTimer(start);f.advance(25);await queue.changeLineTimer('save');
  for(const [index,from,to,kind,voidedAt] of [[2,25,30,'focus',undefined],[3,10,20,'break',undefined],[4,10,20,'focus',iso(22)]] as const){
    f.received.set(uuid(index),{...local,id:uuid(index),status:'saved',voidedAt,
      intervals:[{id:uuid(index+10),kind,start:iso(from),end:iso(to)}]});
  }
  await queue.replayLineTimers(review);
  expect(review).not.toHaveBeenCalled();
  expect(await queue.listLineTimers()).toEqual([]);
});

it('persists native pause/resume/save before ack and leaves unrelated native actions for legacy replay',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(30);
  const action=(id:number,kind:PendingTimerAction['action'],at:number,entryId=uuid(1)):PendingTimerAction=>({
    id:uuid(id),action:kind,at:beginning+at*minute,entryId,version:1,ownerId:'one',
  });
  const legacy=action(30,'pause',3,uuid(99));
  const native=nativeQueue([action(23,'save',30),action(22,'resume',10),legacy,action(21,'pause',5)],true);
  await expect(queue.replayLineTimers(vi.fn(),native)).rejects.toThrow('Ack was interrupted');
  expect(await queue.readLineTimer()).toMatchObject({status:'paused',version:2});
  await f.load().replayLineTimers(vi.fn(),native);
  expect(native.pending()).toEqual([legacy]);
  expect(f.writes[0].intervals).toEqual([
    {kind:'focus',start:iso(0),end:iso(5)},{kind:'focus',start:iso(10),end:iso(30)},
  ]);
});

it('keeps a native thought until its saved entry exists and retries it with its own action id',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(25);
  const native=nativeQueue([
    {id:uuid(40),action:'thought',text:'Check the endpoint',at:beginning+5*minute,entryId:uuid(1),version:1},
    {id:uuid(41),action:'save',at:beginning+25*minute,entryId:uuid(1),version:1},
  ]);
  const thought=vi.fn().mockRejectedValueOnce(Error('Lost thought reply')).mockResolvedValue(undefined);
  await expect(queue.replayLineTimers(vi.fn(),native,thought)).rejects.toThrow('Lost thought reply');
  expect(native.pending()).toEqual([]);
  await f.load().replayLineTimers(vi.fn(),native,thought);
  expect(thought.mock.calls).toEqual([
    ['Check the endpoint',uuid(101),uuid(40)],['Check the endpoint',uuid(101),uuid(40)],
  ]);
  expect(f.api.createManualStudyEntry).toHaveBeenCalledOnce();
  expect(await queue.listLineTimers()).toEqual([]);
});

it('hides records from another owner or session and clears the previous binding on sign-out',async()=>{
  const f=fixture(),queue=f.load(),stop=queue.watchLineTimerOwner();
  await queue.startOfflineTimer(start);
  f.change('two');
  expect(await queue.readLineTimer()).toBeNull();
  expect(await queue.listLineTimers()).toEqual([]);
  f.change('one','new');expect(await queue.listLineTimers()).toEqual([]);
  f.change(null);publishDeviceSessionChange();
  await vi.waitFor(()=>expect(f.data.size).toBe(0));
  await expect(queue.startOfflineTimer(start)).rejects.toThrow('Open your account');
  expect(f.api.createManualStudyEntry).not.toHaveBeenCalled();
  stop();
});

it('does not write the next queued timer after the owner changes during a save',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(1);await queue.changeLineTimer('save');
  await queue.startOfflineTimer({...start,operationId:uuid(2)});f.advance(1);await queue.changeLineTimer('save');
  const send=f.api.createManualStudyEntry;
  f.api.createManualStudyEntry=vi.fn(async input=>{const result=await send(input);f.change('two');return result;});
  await queue.replayLineTimers(vi.fn());
  expect(f.api.createManualStudyEntry).toHaveBeenCalledOnce();
  expect(await queue.listLineTimers()).toEqual([]);
});

it('refuses changed start identities, overlapping local starts and a premature empty save',async()=>{
  const f=fixture(),queue=f.load();
  const first=await queue.startOfflineTimer(start);
  expect(await queue.startOfflineTimer(start)).toEqual(first);
  await expect(queue.startOfflineTimer({...start,intent:'Another task'})).rejects.toThrow('changed');
  await expect(queue.startOfflineTimer({...start,operationId:uuid(2)})).rejects.toThrow('already running');
  await expect(queue.changeLineTimer('save')).rejects.toThrow('Study for a moment');
  await queue.discardLineTimer(uuid(1));
  expect(await queue.readLineTimer()).toBeNull();
  expect(f.api.createManualStudyEntry).not.toHaveBeenCalled();
});

it('refuses a stale pause, save or undo after another tab changes the local timer',async()=>{
  const f=fixture(),queue=f.load();
  const first=await queue.startOfflineTimer(start);f.advance(5);
  await f.load().changeLineTimer('pause',undefined,{},first);
  await expect(queue.changeLineTimer('save',undefined,{},first)).rejects.toMatchObject({code:'conflict'});
  await expect(queue.discardLineTimer(first.id,first.version)).rejects.toMatchObject({code:'conflict'});
  expect(await queue.readLineTimer()).toMatchObject({status:'paused',version:2});
  await expect(queue.changeLineTimer('resume',undefined,{}, {id:uuid(99),version:2})).rejects.toMatchObject({code:'conflict'});
  expect(f.api.createManualStudyEntry).not.toHaveBeenCalled();
});

it('validates a blank intent before writing any local record',async()=>{
  const f=fixture(),queue=f.load();
  await expect(queue.startOfflineTimer({...start,intent:'   '})).rejects.toMatchObject({code:'invalid'});
  expect(await queue.listLineTimers()).toEqual([]);
  expect(f.data.size).toBe(0);
});

it('uses the existing phase clock for a timed focus, pause gap and new focus after break',async()=>{
  const f=fixture(),queue=f.load();
  const entry=await queue.startOfflineTimer({...start,mode:'pomodoro',config:{focus_minutes:25,break_minutes:5}});
  expect(nativeTimerState(entry,beginning)?.phaseEndsAt).toBe(beginning+25*minute);
  f.advance(10);await queue.changeLineTimer('pause');f.advance(7);
  expect(timedPhase(await queue.readLineTimer(),beginning+17*minute)).toMatchObject({paused:true,remainingMs:15*minute});
  const resumed=await queue.changeLineTimer('resume');
  expect(nativeTimerState(resumed,beginning+17*minute)?.phaseEndsAt).toBe(beginning+32*minute);
  f.advance(15);const rest=await queue.changeLineTimer('break');
  expect(nativeTimerState(rest,beginning+32*minute)).toMatchObject({status:'break',phaseEndsAt:beginning+37*minute});
  f.advance(5);const next=await queue.changeLineTimer('resume');
  expect(nativeTimerState(next,beginning+37*minute)).toMatchObject({cycle:2,phaseEndsAt:beginning+62*minute});
});

it('maps a locally parked thought to the saved entry once, and refuses changed duplicate words',async()=>{
  const f=fixture(),queue=f.load(),thought=vi.fn();
  await queue.startOfflineTimer(start);
  await queue.parkLineThought(uuid(1),'  Ask about the limit  ',uuid(70));
  await queue.parkLineThought(uuid(1),'Ask about the limit',uuid(70));
  await expect(queue.parkLineThought(uuid(1),'Changed',uuid(70))).rejects.toThrow('changed');
  f.advance(25);await queue.changeLineTimer('save');
  await f.load().replayLineTimers(vi.fn(),undefined,thought);
  expect(thought).toHaveBeenCalledExactlyOnceWith('Ask about the limit',uuid(101),uuid(70));
});

it('keeps one generated operation id for an older native thought id across a cut reply',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(25);
  const native=nativeQueue([
    {id:'old-native-thought',action:'thought',text:'Try another proof',at:beginning+5*minute,entryId:uuid(1),version:1},
    {id:uuid(71),action:'save',at:beginning+25*minute,entryId:uuid(1),version:1},
  ]);
  const thought=vi.fn().mockRejectedValueOnce(Error('Cut reply')).mockResolvedValue(undefined);
  await expect(queue.replayLineTimers(vi.fn(),native,thought)).rejects.toThrow('Cut reply');
  await f.load().replayLineTimers(vi.fn(),native,thought);
  expect(thought.mock.calls[0]).toEqual(thought.mock.calls[1]);
  expect(thought.mock.calls[0][2]).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
});

it('checks the owner again when a local-save event changes accounts before the server call',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(25);await queue.changeLineTimer('save');
  window.addEventListener(LINE_TIMER_CHANGED,()=>f.change('two'),{once:true});
  await queue.replayLineTimers(vi.fn());
  expect(f.api.createManualStudyEntry).not.toHaveBeenCalled();
});

it('allows local discard after a definitive rejected save but not an uncertain response',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(25);await queue.changeLineTimer('save');
  f.api.createManualStudyEntry=vi.fn().mockRejectedValue(Object.assign(Error('Subject was removed'),{code:'not_found',writeRejected:true}));
  await expect(queue.replayLineTimers(vi.fn())).rejects.toMatchObject({code:'not_found'});
  await queue.discardLineTimer(uuid(1));
  expect(await queue.listLineTimers()).toEqual([]);
  await queue.startOfflineTimer({...start,operationId:uuid(2)});f.advance(25);await queue.changeLineTimer('save');
  f.api.createManualStudyEntry=vi.fn().mockRejectedValue(Error('Connection lost'));
  await expect(queue.replayLineTimers(vi.fn())).rejects.toThrow('Connection lost');
  await expect(queue.discardLineTimer(uuid(2))).rejects.toThrow('Reconnect');
  expect(await queue.listLineTimers()).toHaveLength(1);
});

it('keeps a save uncertain when only its readback reports not found',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);f.advance(25);await queue.changeLineTimer('save');
  f.api.createManualStudyEntry=vi.fn().mockRejectedValue(Object.assign(Error('Readback failed'),{code:'not_found'}));
  await expect(queue.replayLineTimers(vi.fn())).rejects.toMatchObject({code:'not_found'});
  await expect(queue.discardLineTimer(uuid(1))).rejects.toThrow('Reconnect');
});

it('undoes a local thought before delivery and refuses to claim Undo after an uncertain thought send',async()=>{
  const f=fixture(),queue=f.load();
  await queue.startOfflineTimer(start);await queue.parkLineThought(uuid(1),'First thought',uuid(80));
  await queue.unparkLineThought(uuid(1),uuid(80));
  await expect(queue.unparkLineThought(uuid(1),uuid(80))).rejects.toMatchObject({code:'conflict'});
  await queue.parkLineThought(uuid(1),'Second thought',uuid(81));
  f.advance(25);await queue.changeLineTimer('save');
  const send=vi.fn().mockRejectedValueOnce(Error('Lost reply')).mockResolvedValue(undefined);
  await expect(queue.replayLineTimers(vi.fn(),undefined,send)).rejects.toThrow('Lost reply');
  await expect(queue.unparkLineThought(uuid(1),uuid(81))).rejects.toMatchObject({code:'conflict'});
  await queue.replayLineTimers(vi.fn(),undefined,send);
  expect(send.mock.calls).toEqual([
    ['Second thought',uuid(101),uuid(81)],['Second thought',uuid(101),uuid(81)],
  ]);
});
