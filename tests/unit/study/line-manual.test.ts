import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {createLiveStudyApi} from '../../../src/data/study/live';
import {liveClient} from '../../../src/data/live/client';
import type {NewManualStudyEntry} from '../../../src/data/study/contract';

vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}));

const operationId='8645f364-d076-49a0-92be-ec4c5230311c';
const start='2026-11-09T04:11:00.000Z',end='2026-11-09T04:36:00.000Z';
const input:NewManualStudyEntry={operationId,intent:'Read a proof',intervals:[{kind:'focus',start,end}]};

beforeEach(()=>{
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-09T05:00:00Z'));
});
afterEach(()=>{
  vi.useRealTimers();
  vi.clearAllMocks();
  sessionStorage.clear();
});

it('persists one 25-minute entry through simultaneous delivery, restart and a lost reply',async()=>{
  const demo=createDemoStudyApi(true);
  const [first,second]=await Promise.all([demo.createManualStudyEntry(input),demo.createManualStudyEntry(input)]);
  expect(second).toEqual(first);
  expect(first.record).toMatchObject({source:'manual',status:'saved',approximate:true,intervals:[{kind:'focus',start,end}]});
  expect(first.record).not.toHaveProperty('operationId');
  const resumed=createDemoStudyApi(true);
  const replay=await resumed.createManualStudyEntry(JSON.parse(JSON.stringify(input)));
  expect(replay).toEqual(first);
  expect(await resumed.listStudyEntries({start,end})).toEqual([first.record]);
});

it('rejects changed payloads and does not overwrite corrections during replay',async()=>{
  const api=createDemoStudyApi(true);
  const {record}=await api.createManualStudyEntry(input);
  await expect(api.createManualStudyEntry({...input,intent:'Another entry'})).rejects.toMatchObject({code:'conflict'});
  await expect(api.createManualStudyEntry({...input,intervals:[{kind:'focus',start,end:'2026-11-09T04:37:00Z'}]}))
    .rejects.toMatchObject({code:'conflict'});
  const changed=await api.correctStudyEntry(record.id,record.version,{intent:'Revised'});
  const resumed=createDemoStudyApi(true);
  expect(await resumed.createManualStudyEntry(input)).toEqual(changed);
  await resumed.voidStudyEntry(record.id,changed.record.version);
  await expect(resumed.createManualStudyEntry(input)).rejects.toMatchObject({code:'conflict'});
});

it('keeps first-use demo receipts separate and still allows two independent old-style saves',async()=>{
  const first=(await createDemoStudyApi(true).createManualStudyEntry(input)).record.id;
  const regular=createDemoStudyApi(false);
  const second=(await regular.createManualStudyEntry(input)).record.id;
  const old={intent:input.intent,intervals:input.intervals};
  const third=(await regular.createManualStudyEntry(old)).record.id;
  const fourth=(await regular.createManualStudyEntry(old)).record.id;
  expect(new Set([first,second,third,fourth]).size).toBe(4);
});

it('reuses the original command envelope after a dropped live response, with no ID in the patch',async()=>{
  const row={id:'saved',source:'manual',status:'saved',version:1,approximate:true,intent:input.intent,
    created_at:end,updated_at:end,saved_at:end,study_intervals:[{id:'span',kind:'focus',started_at:start,ended_at:end}]};
  const rpc=vi.fn().mockRejectedValueOnce(Error('Lost reply'))
    .mockResolvedValueOnce({data:{status:'ok',actionNo:17,changed:[{id:'saved',version:1}]},error:null})
    .mockResolvedValueOnce({data:{status:'conflict',changed:[]},error:null});
  const eq=vi.fn(()=>({maybeSingle:async()=>({data:row,error:null})}));
  vi.mocked(liveClient).mockReturnValue({rpc,from:()=>({select:()=>({eq})})} as never);
  await expect(createLiveStudyApi().createManualStudyEntry(input)).rejects.toThrow('Lost reply');
  const resumed=createLiveStudyApi();
  const receipt=await resumed.createManualStudyEntry(input);
  expect(receipt).toMatchObject({record:{id:'saved',intervals:[{start,end}]},actionNo:17});
  expect(eq).toHaveBeenCalledWith('id','saved');
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
  expect(rpc.mock.calls[0]).toEqual(['study_command',{p:{
    schemaVersion:1,resource:'study_entries',operation:'create_manual',operationId,
    patch:{intent:input.intent,intervals:[{kind:'focus',started_at:start,ended_at:end}]},
  }}]);
  await expect(resumed.createManualStudyEntry({...input,intent:'Different'})).rejects.toMatchObject({code:'conflict'});
});

it('rejects a malformed operation identifier before writing or contacting the server',async()=>{
  const demo=createDemoStudyApi(true);
  for(const api of [demo,createLiveStudyApi()]){
    await expect(api.createManualStudyEntry({...input,operationId:'invalid'})).rejects.toMatchObject({code:'invalid'});
  }
  expect(liveClient).not.toHaveBeenCalled();
  expect(await demo.listStudyEntries({start,end})).toEqual([]);
});

it('does not mark readback, transport or malformed reply failures as rejected writes',async()=>{
  const rpc=vi.fn()
    .mockResolvedValueOnce({data:{status:'ok',changed:[{id:'saved',version:1}]},error:null})
    .mockRejectedValueOnce(Object.assign(Error('Failed to fetch'),{code:'not_found'}))
    .mockResolvedValueOnce({data:null,error:{code:'',message:'Invalid network response'}})
    .mockResolvedValueOnce({data:{status:'ok',changed:[]},error:null});
  const eq=vi.fn(()=>({maybeSingle:async()=>({data:null,error:null})}));
  vi.mocked(liveClient).mockReturnValue({rpc,from:()=>({select:()=>({eq})})} as never);
  const api=createLiveStudyApi();
  for(const code of ['not_found','not_found','invalid','invalid']){
    const save=api.createManualStudyEntry(input);
    await expect(save).rejects.toMatchObject({code});
    await expect(save).rejects.not.toHaveProperty('writeRejected');
  }
  expect(eq).toHaveBeenCalledOnce();
});

it('marks preflight failures and definitive rejections only for explicit manual operation IDs',async()=>{
  const rpc=vi.fn()
    .mockResolvedValueOnce({data:{status:'conflict'},error:null})
    .mockResolvedValueOnce({data:null,error:{code:'23503',message:'Subject not found'}})
    .mockResolvedValueOnce({data:{status:'conflict'},error:null});
  vi.mocked(liveClient).mockReturnValue({rpc} as never);
  const live=createLiveStudyApi();
  for(const api of [live,createDemoStudyApi(true)]){
    await expect(api.createManualStudyEntry({...input,intent:' '})).rejects.toMatchObject({code:'invalid',writeRejected:true});
    await expect(api.createManualStudyEntry({...input,operationId:undefined,intent:' '})).rejects.not.toHaveProperty('writeRejected');
  }
  await expect(live.createManualStudyEntry(input)).rejects.toMatchObject({code:'conflict',writeRejected:true});
  await expect(live.createManualStudyEntry(input)).rejects.toMatchObject({code:'not_found',writeRejected:true});
  await expect(live.createManualStudyEntry({...input,operationId:undefined})).rejects.not.toHaveProperty('writeRejected');
});
