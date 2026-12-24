import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoTaskApi } from '../../../src/data/tasks/demo';
import { createLiveTaskApi } from '../../../src/data/tasks/live';
import { liveClient } from '../../../src/data/live/client';
import { setTaskPartDone, type TaskExtraPatch } from '../../../src/data/tasks/contract';
import { getTaskApi, setTaskApiForTests } from '../../../src/data/tasks';

vi.mock('../../../src/data/live/client', () => ({liveClient:vi.fn()}));
const parts = (n: number) => Array.from({length:n}, (_, i) => ({id:'p'+i, title:'Step '+i, done:i<3}));
const id = '20000000-0000-4000-8000-000000000001';
const fileId = '20000000-0000-4000-8000-000000000002';
const remindAt = '2026-12-23T10:00:00+05:30';

afterEach(() => {
  sessionStorage.clear();
  setTaskApiForTests(null);
  window.history.replaceState(null,'','/');
});

describe('Task details', () => {
  it('opens a task without parts and keeps old edits and new details independent through the app API', async () => {
    window.history.replaceState(null,'','/?demo=1');
    const api = getTaskApi();
    const old = (await api.getTask('demo-task-1'))!;
    expect(old.parts ?? []).toEqual([]);
    const saved = await api.updateTaskExtra!(old.id, old.version, {parts:parts(5), link:'https://example.invalid/',fileId,remindAt});
    expect(saved.record.parts?.filter(p => p.done)).toHaveLength(3);
    const tick = await setTaskPartDone(api,saved.record,'p3',true);
    expect(tick.record.parts?.filter(p => p.done)).toHaveLength(4);
    const edited = await api.updateTask(old.id, tick.record.version, {title:'Next'});
    expect(edited.record).toMatchObject({title:'Next', parts:tick.record.parts, link:saved.record.link, fileId, remindAt});
    const cleared = await api.updateTaskExtra!(old.id,edited.record.version,{parts:null,link:null,fileId:null,remindAt:null});
    expect(cleared.record).toMatchObject({title:'Next',parts:[],link:null,fileId:null,remindAt:null});
  });

  it('re-reads once and applies just the requested tick to the latest list after a concurrent change', async () => {
    const a = createDemoTaskApi(), b = createDemoTaskApi();
    const {record} = await a.updateTaskExtra!('demo-task-1',1,{parts:parts(5)});
    await setTaskPartDone(a,record,'p3',true);
    const save = vi.spyOn(b,'updateTaskExtra');
    const changed = await setTaskPartDone(b,record,'p4',true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(changed.record.parts?.filter(p => p.done)).toHaveLength(5);
    expect(changed.record.version).toBe(4);
    await a.updateTaskExtra!(record.id,4,{parts:parts(4)});
    await expect(setTaskPartDone(b,changed.record,'p4',false)).rejects.toMatchObject({code:'conflict'});
    expect((await a.getTask(record.id))?.parts).toHaveLength(4);
  });

  it('isolates copies and accepts exactly fifty unique parts with bounded names', async () => {
    const api = createDemoTaskApi();
    const list = parts(50);
    list[0].title='𐀀'.repeat(200);
    const saved = await api.updateTaskExtra!('demo-task-1',1,{parts:list});
    list[0].title='mutated';
    saved.record.parts![0].title='changed';
    expect((await api.getTask('demo-task-1'))?.parts?.[0].title).toBe('𐀀'.repeat(200));
    const item = list[0];
    for (const patch of [
      {}, {status:'completed'}, {parts:parts(51)}, {parts:[item,item]}, {parts:[{...item,done:1}]},
      {parts:[{...item,title:' trailing '}]}, {parts:[{...item,title:'x'.repeat(201)}]},
      {parts:[{...item,id:'?'}]}, {parts:[{...item,position:1}]},
      {link:'file:///test'}, {link:'https://example.invalid/ a'}, {remindAt:'2026-12-23'},
    ]) await expect(api.updateTaskExtra!('demo-task-1',2,patch as TaskExtraPatch)).rejects.toMatchObject({code:'invalid'});
    expect((await api.getTask('demo-task-1'))?.version).toBe(2);
  });

  it('reuses the operation id after a lost answer and loads the new record only through the owner read', async () => {
    const rpc=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      data:{status:'ok',id,version:2,actionNo:15},error:null,
    }).mockResolvedValueOnce({data:{status:'conflict',currentVersion:3},error:null});
    const query = {select:vi.fn().mockReturnThis(), eq:vi.fn().mockReturnThis(),
      maybeSingle:vi.fn().mockResolvedValue({data:{id,version:2,parts:parts(2),link:null,file_id:fileId,remind_at:remindAt},error:null})};
    vi.mocked(liveClient).mockReturnValue({rpc,from:()=>query} as never);
    const api = createLiveTaskApi();
    const patch={fileId,remindAt,link:null};
    await expect(api.updateTaskExtra!(id,1,patch)).rejects.toThrow('offline');
    const saved=await api.updateTaskExtra!(id,1,patch);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[0]).toEqual(['task_extra_command',{p:{
      schemaVersion:1,resource:'tasks',operation:'update',operationId:expect.any(String),
      target:{id},expectedVersion:1,patch:{file_id:fileId,remind_at:remindAt,link:null},
    }}]);
    expect(saved).toMatchObject({record:{version:2,id,parts:parts(2),fileId,remindAt,link:null},actionNo:15});
    await expect(api.updateTaskExtra!(id,2,{link:null})).rejects.toMatchObject({code:'conflict'});
    expect(query.maybeSingle).toHaveBeenCalledTimes(1);
  });
});
