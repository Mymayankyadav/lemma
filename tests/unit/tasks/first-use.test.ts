import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {createDemoThoughtApi} from '../../../src/data/parked-thoughts/demo';
import {getTaskApi,setTaskApiForTests,type TaskQuery} from '../../../src/data/tasks';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';

const profile=(value:string,flags='lineLook')=>history.replaceState({},'', '/?demo='+value+'&flags='+flags);
const key='lemma.v6.demo.tasks.v1';
const first=key+'.first-use';
const all:TaskQuery={status:['backlog','in_progress','completed','cancelled']};
const previous=location.href;
beforeEach(()=>{sessionStorage.clear();setTaskApiForTests(null);});
afterEach(()=>{sessionStorage.clear();setTaskApiForTests(null);history.replaceState({},'',previous);});

describe('first-use tasks',()=>{
  it('opens empty, persists new work, and leaves the original six tasks in the other demo profiles',async()=>{
    profile('1');
    const regular=getTaskApi();
    expect((await regular.listTasks(all)).total).toBe(6);
    expect(await regular.getTask('demo-task-1')).toMatchObject({title:'Prove continuity'});
    const seeded=sessionStorage.getItem(key);
    profile('first-use');
    const empty=getTaskApi();
    expect(await empty.listTasks(all)).toEqual({items:[],total:0,nextCursor:null});
    const {record}=await empty.createTask({title:'Read chapter one'});
    expect(await createDemoTaskApi().getTask(record.id)).toEqual(record);
    expect(sessionStorage.getItem(key)).toBe(seeded);
    for(const other of ['1','stress','extreme']){
      profile(other);
      expect((await getTaskApi().listTasks(all)).total).toBe(6);
      expect(await getTaskApi().getTask(record.id)).toBeNull();
    }
    profile('first-use');
    expect((await getTaskApi().listTasks(all)).items).toEqual([record]);
  });
  it('keeps the sample tasks of the older pages on a first day until the new look is on',async()=>{
    profile('first-use','-lineLook');
    expect((await getTaskApi().listTasks(all)).total).toBe(6);
    const thought=createDemoThoughtApi();
    const {record}=await thought.convertToTask('demo-thought-1',1,{title:'Beside the samples'});
    expect((await getTaskApi().listTasks(all)).total).toBe(7);
    expect(sessionStorage.getItem(first)).toBeNull();
    profile('first-use');
    expect((await getTaskApi().listTasks(all)).items).toEqual([]);
    profile('first-use','-lineLook');
    expect(await getTaskApi().getTask(record.task.id)).toEqual(record.task);
  });
  it('binds deferred adapters before a profile switch and never falls back to seeds on damaged first-use storage',async()=>{
    profile('first-use');
    sessionStorage.setItem(first,'{broken');
    const pending=getTaskApi();
    profile('1');
    expect((await pending.listTasks(all)).items).toEqual([]);
    expect((await getTaskApi().listTasks(all)).total).toBe(6);
  });
  it('converts and rolls back a parked thought using only the first-use task snapshot',async()=>{
    profile('first-use');
    const thoughts=createDemoThoughtApi();
    const original=await thoughts.getThought('demo-thought-1');
    await expect(thoughts.convertToTask('demo-thought-1',1,{title:'Bad',priority:'forged' as never})).rejects.toThrow();
    expect(sessionStorage.getItem(first)).toBeNull();
    expect(await thoughts.getThought('demo-thought-1')).toEqual(original);
    const {record}=await thoughts.convertToTask('demo-thought-1',1,{title:'My first task'});
    expect((await getTaskApi().listTasks(all)).items).toEqual([record.task]);
    expect(sessionStorage.getItem(key)).toBeNull();
  });
});
