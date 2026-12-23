import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {deviceLineTimers,nativeTimerState} from '../../../src/platform/timer';
import {publishDeviceSessionChange} from '../../../src/data/deviceSession';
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
  api.createManualStudyEntry=vi.fn(async input=>{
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
