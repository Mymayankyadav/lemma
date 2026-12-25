import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {deviceOutbox,type Tick,type LineWaiting} from '../../../src/data/outbox';
import {createLiveTaskApi} from '../../../src/data/tasks/live';
import {createLiveStudyApi} from '../../../src/data/study/live';
import {liveClient} from '../../../src/data/live/client';

vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));
type Store=NonNullable<Parameters<typeof deviceOutbox>[0]>;
type Sealed=NonNullable<Awaited<ReturnType<Store['get']>>>;
const uuid=(index:number)=>'12345678-a210-4e4f-961e-'+String(index).padStart(12,'0');
const tick=(n:number,kind:Tick['kind']='task'):Tick=>({
  owner:'one',operationId:uuid(n),kind,id:uuid(100+n),expectedVersion:1,done:true,
});
const line:LineWaiting={kind:'line',owner:'one',operationId:uuid(3),text:'Keep a note',page:'/',zone:'UTC',at:123,
  part:{action:'note',values:{},marks:[],asks:[],assumed:[],choices:[],sure:1,start:0,end:11}};

function fixture(){
  let now=Date.UTC(2026,11,23),owner='one',key='one:first';
  const data=new Map<string,Sealed>();
  const store:Store={
    async get(id){return data.get(id);},
    async replace(id,sealed){if(sealed)data.set(id,sealed);else data.delete(id);},
  };
  const load=(tick:(job:Tick)=>Promise<void>)=>deviceOutbox(store,()=>({owner,key}),()=>now,tick);
  return {load,data,change(next:string,session='first'){owner=next;key=owner+':'+session;},
    advance(ms:number){now+=ms;}};
}

beforeEach(()=>vi.stubGlobal('crypto',webcrypto));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

it('replays in enqueue order once across a restart, including a cut reply and retry with the same id',async()=>{
  const f=fixture();
  const received=new Set<string>();
  const writes:string[]=[],attempts:string[]=[];
  let cut=true;
  const send=async(job:Tick)=>{
    attempts.push(job.operationId);
    if(!received.has(job.operationId)){received.add(job.operationId);writes.push(job.id);}
    if(cut){cut=false;throw Error('Connection lost after receipt');}
  };
  const old=f.load(send);
  await Promise.all([old.queueTick(tick(1)),old.queueTick(tick(1)),old.queueTick(tick(2,'block'))]);
  expect([...f.data.keys()]).toEqual(['one:first']);
  expect(f.data.get('one:first')?.key.extractable).toBe(false);
  expect(await f.load(send).replayTicks('one')).toBe(0);
  expect(writes).toEqual([tick(1).id]);
  const retry=f.load(send);
  expect(await retry.listWaiting('one')).toHaveLength(2);
  expect(await Promise.all([retry.replayTicks('one'),retry.replayTicks('one')])).toEqual([2,0]);
  expect(writes).toEqual([tick(1).id,tick(2).id]);
  expect(attempts).toEqual([uuid(1),uuid(1),uuid(2)]);
  expect(f.data.size).toBe(0);
});

it('separates owners and sessions, refusing another account before enqueue, discard or replay',async()=>{
  const f=fixture(),send=vi.fn();
  const queue=f.load(send);
  await queue.queueTick(tick(1));
  f.change('two');
  expect(await queue.listWaiting('one')).toEqual([]);
  expect(await queue.listWaiting('two')).toEqual([]);
  await expect(queue.queueTick(tick(2))).rejects.toThrow();
  await expect(queue.discardWaiting('one',uuid(1))).rejects.toThrow();
  expect(await queue.replayTicks('one')).toBe(0);
  f.change('one','new');
  expect(await queue.listWaiting('one')).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  f.change('one');
  expect(await queue.listWaiting('one')).toHaveLength(1);
  await queue.clear('one:first');
  expect(await queue.listWaiting('one')).toEqual([]);
});

it('never continues into the next write after an account change mid-flight',async()=>{
  const f=fixture(),send=vi.fn(async()=>f.change('two'));
  const queue=f.load(send);
  await queue.queueTick(tick(1));
  await queue.queueTick(tick(2));
  await queue.replayTicks('one');
  expect(send).toHaveBeenCalledOnce();
  expect(await queue.listWaiting('two')).toEqual([]);
});

it('leaves a stale version for review, without retrying over a later version',async()=>{
  const f=fixture();
  const send=vi.fn(async(job:Tick)=>{
    if(job.id===tick(1).id)throw Object.assign(Error('stale'),{code:'conflict'});
  });
  const queue=f.load(send);
  await queue.queueTick(tick(1));await queue.queueTick(tick(2));
  expect(await queue.replayTicks('one')).toBe(1);
  expect(await queue.listWaiting('one')).toMatchObject([
    {...tick(1),status:'conflict',reason:'This changed on another device.'},
  ]);
  expect(await f.load(send).replayTicks('one')).toBe(0);
  expect(send).toHaveBeenCalledTimes(2);
  await queue.discardWaiting('one',uuid(1));
  expect(await queue.listWaiting('one')).toEqual([]);
});

it('shares one FIFO with supported bar commands and never replays a different action as a waiting one',async()=>{
  const f=fixture();
  const order:string[]=[];
  const queue=f.load(async job=>{order.push(job.id);});
  await queue.enqueueWaiting(line);
  await queue.queueTick(tick(4));
  await expect(queue.enqueueWaiting({...line,operationId:uuid(5),part:{...line.part,action:'spend',values:{}}})).rejects.toThrow();
  expect(await queue.replayTicks('one')).toBe(0);
  expect(await queue.replayWaiting('one',async(job,current)=>{
    expect(current()).toBe(true);order.push(job.text);
  })).toBe(2);
  expect(order).toEqual([line.text,tick(4).id]);
});

it('keeps the first 30 writes, expires them after seven days, and refuses malformed identities',async()=>{
  const f=fixture(),queue=f.load(vi.fn());
  await expect(queue.queueTick({...tick(1),expectedVersion:0})).rejects.toThrow();
  await expect(queue.queueTick({...tick(1),operationId:'wrong'})).rejects.toThrow();
  for(let n=0;n<30;n++)await queue.queueTick(tick(n));
  await expect(queue.queueTick({...tick(1),done:false})).rejects.toThrow();
  await expect(queue.queueTick(tick(31))).rejects.toThrow();
  expect(await queue.listWaiting('one')).toHaveLength(30);
  f.advance(7*86400000);
  expect(await queue.listWaiting('one')).toEqual([]);
  expect(f.data.size).toBe(0);
});

it('forwards the same operation id to existing RPCs and generates separate ids for normal three-argument calls',async()=>{
  const rpc=vi.fn(async(_name:string,_args:{p:{operationId:string}})=>({
    data:{status:'conflict',changed:[],conflict:{currentVersion:3}},error:null,
  }));
  vi.mocked(liveClient).mockReturnValue({rpc} as never);
  const id=uuid(10),operationId=uuid(11);
  const calls=[
    (options?:{operationId?:string})=>options?createLiveTaskApi().updateTask(id,1,{status:'completed'},options):
      createLiveTaskApi().updateTask(id,1,{status:'completed'}),
    (options?:{operationId?:string})=>options?createLiveStudyApi().updateCalendarBlock(id,1,{status:'done'},options):
      createLiveStudyApi().updateCalendarBlock(id,1,{status:'done'}),
  ];
  for(const [index,call] of calls.entries()){
    rpc.mockClear();
    await expect(call({operationId:'wrong'})).rejects.toMatchObject({code:'invalid'});
    expect(rpc).not.toHaveBeenCalled();
    for(const options of [{operationId},{operationId},undefined,undefined]){
      await expect(call(options)).rejects.toMatchObject({code:'conflict'});
    }
    const recorded=rpc.mock.calls.map(([name,{p}])=>{
      expect(name).toBe(index?'study_command':'task_command');
      expect(p).toMatchObject({target:{id},expectedVersion:1,operation:'update'});
      return p.operationId;
    });
    expect(recorded.slice(0,2)).toEqual([operationId,operationId]);
    expect(new Set(recorded).size).toBe(3);
  }
});
