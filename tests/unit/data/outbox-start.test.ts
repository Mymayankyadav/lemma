import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {deviceOutbox,type LineWaiting} from '../../../src/data/outbox';
import {startOutbox,hasWaitingKey,type Binding} from '../../../src/data/outboxStart';
import {publishDeviceSessionChange} from '../../../src/data/deviceSession';

const one={owner:'one',key:'one:first'};
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
const reconnect=()=>window.dispatchEvent(new Event('online'));
let stop:(()=>void)|undefined;
beforeEach(()=>{
  vi.stubGlobal('indexedDB',{});
  vi.stubGlobal('crypto',webcrypto);
});
afterEach(()=>{
  stop?.();stop=undefined;
  vi.unstubAllGlobals();vi.restoreAllMocks();
});

it('does not create a database when there has never been an outbox',async()=>{
  const open=vi.fn();
  const db={open,databases:async()=>[{name:'other'}]} as unknown as IDBFactory;
  expect(await hasWaitingKey(one.key,db)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

it('does not import before sign-in or for another account’s waiting key with the flag off',async()=>{
  const load=vi.fn();
  const present=vi.fn(async(key:string)=>key==='two:first');
  let account:Binding|null=null;
  stop=startOutbox(false,load,vi.fn(),present,()=>account);
  await settle();
  expect(present).not.toHaveBeenCalled();
  account=one;
  publishDeviceSessionChange();
  await settle();
  expect(present).toHaveBeenCalledWith(one.key);
  expect(load).not.toHaveBeenCalled();
});

it.each([{owner:'two',key:'two:first'},{owner:'one',key:'one:second'}])(
  'rejects a delayed key lookup if the active session becomes $key',async next=>{
    let account=one;
    let answer!:(yes:boolean)=>void;
    const present=vi.fn((key:string)=>key===one.key?new Promise<boolean>(resolve=>answer=resolve):Promise.resolve(false));
    const load=vi.fn();
    stop=startOutbox(false,load,vi.fn(),present,()=>account);
    await settle();
    account=next;
    publishDeviceSessionChange();
    answer(true);
    await settle();
    expect(present).toHaveBeenCalledWith(next.key);
    expect(load).not.toHaveBeenCalled();
  });

it('starts immediately when enabled but never runs a worker loaded after sign-out',async()=>{
  let account:Binding|null=one;
  let finish!:()=>void;
  const watchWaitingOwner=vi.fn(()=>vi.fn()),resumeWaiting=vi.fn(async()=>0);
  const present=vi.fn();
  const load=vi.fn(async()=>{
    await new Promise<void>(resolve=>finish=resolve);
    return {watchWaitingOwner,resumeWaiting};
  });
  stop=startOutbox(true,load,vi.fn(),present,()=>account);
  await settle();
  expect(present).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledOnce();
  account=null;
  publishDeviceSessionChange();
  finish();
  await settle();
  expect(watchWaitingOwner).not.toHaveBeenCalled();
  expect(resumeWaiting).not.toHaveBeenCalled();
});

it('resumes a note with the flag off, once on reconnect, then leaves no key to load again',async()=>{
  type Store=NonNullable<Parameters<typeof deviceOutbox>[0]>;
  const data=new Map<string,NonNullable<Awaited<ReturnType<Store['get']>>>>();
  const store:Store={
    async get(id){return data.get(id);},
    async replace(id,value){if(value)data.set(id,value);else data.delete(id);},
  };
  const note:LineWaiting={kind:'line',owner:one.owner,operationId:crypto.randomUUID(),text:'note for later',page:'/',zone:'UTC',at:Date.now(),
    part:{action:'note',values:{},marks:[],asks:[],assumed:[],choices:[],sure:1,start:0,end:14}};
  const online=vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  await deviceOutbox(store,()=>one).enqueueWaiting(note);
  const saved:string[]=[];
  const fresh=deviceOutbox(store,()=>one);
  const unwatch=vi.fn(),watchWaitingOwner=vi.fn(()=>unwatch),refresh=vi.fn();
  const load=vi.fn(async()=>({
    watchWaitingOwner,
    resumeWaiting:(owner:string,current:()=>boolean)=>fresh.replayWaiting(owner,async row=>{
      if(current())saved.push(row.text);
    }),
  }));
  stop=startOutbox(false,load,refresh,async key=>data.has(key),()=>one);
  await settle();
  expect(saved).toEqual([]);
  expect(watchWaitingOwner).toHaveBeenCalledOnce();
  online.mockReturnValue(true);
  reconnect();reconnect();
  await vi.waitFor(()=>expect(refresh).toHaveBeenCalledOnce());
  expect(saved).toEqual([note.text]);
  expect(data.size).toBe(0);
  load.mockClear();
  reconnect();
  await settle();
  expect(load).not.toHaveBeenCalled();
  expect(watchWaitingOwner).toHaveBeenCalledOnce();
  expect(saved).toEqual([note.text]);
  stop?.();stop=undefined;
  expect(unwatch).toHaveBeenCalledOnce();
});
