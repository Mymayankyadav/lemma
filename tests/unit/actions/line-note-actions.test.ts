import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cardFromNote,taskFromNote,type NoteCardInput} from '../../../src/features/search/line/noteActions';
import {captureNote,thoughtNote} from '../../../src/features/search/line/keptNotes';
import {getThoughtApi,setThoughtApiForTests} from '../../../src/data/parked-thoughts';
import {createDemoThoughtApi} from '../../../src/data/parked-thoughts/demo';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {getTaskApi,setTaskApiForTests} from '../../../src/data/tasks';
import {getQuickCaptureApi} from '../../../src/data/quick-captures';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {LiveAdapter} from '../../../src/data/live/adapter';
import {authGeneration,authOwner,publishAuth} from '../../../src/data/authBoundary';
import * as adapters from '../../../src/data';
import * as client from '../../../src/data/live/client';

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
const original=location.href;
const now=new Date('2026-12-23T12:00:00Z');
async function thought() {
  const {record}=await getThoughtApi().createThought({text:'Try a second proof'});
  return thoughtNote(record,now,'UTC');
}
async function note() {
  return captureNote(await getQuickCaptureApi().save({id:crypto.randomUUID(),body:'Which map is open?',files:[]}),now,'UTC');
}
const card=():NoteCardInput=>({front:'Which map is open?',back:'A projection',projectSlug:demoSeedFixture.notes[0].note.projectSlug,
  tags:['maps','topology'],type:'reverse',kind:'example',operationId:crypto.randomUUID()});

beforeEach(()=>{
  sessionStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=lineLook');
  setThoughtApiForTests(createDemoThoughtApi());
  setTaskApiForTests(createDemoTaskApi(true));
});
afterEach(()=>{
  vi.restoreAllMocks();
  publishAuth(null);
  setThoughtApiForTests(null);
  setTaskApiForTests(null);
  history.replaceState({},'',original);
  sessionStorage.clear();
});
it('converts the actual parked thought and undoes just that pair after unrelated writes',async()=>{
  const source=await thought(),tasks=getTaskApi(),thoughts=getThoughtApi();
  const done=await taskFromNote(source,'Try a second proof',crypto.randomUUID());
  expect(await thoughts.getThought(source.sourceId)).toMatchObject({status:'converted',destinationId:done.taskId});
  expect(await tasks.getTask(done.taskId)).toMatchObject({title:source.title});
  const other=await thought();
  const saved=await tasks.createTask({title:'Read a chapter'});
  await done.undo();
  expect(await createDemoTaskApi(true).getTask(done.taskId)).toBeNull();
  expect(await createDemoThoughtApi().getThought(source.sourceId)).toMatchObject({status:'open',destinationId:null,
    destinationKind:null,text:source.text,version:source.version+2});
  expect(await tasks.getTask(saved.record.id)).toEqual(saved.record);
  expect(await thoughts.getThought(other.sourceId)).toEqual(other.thought);
  await expect(done.undo()).rejects.toThrow(/changed/);
});
it('preserves a changed converted task and its thought',async()=>{
  const source=await thought(),tasks=getTaskApi();
  const done=await taskFromNote(source,source.title,crypto.randomUUID());
  await tasks.updateTask(done.taskId,1,{title:'My new title'});
  await expect(done.undo()).rejects.toThrow(/changed/);
  expect(await tasks.getTask(done.taskId)).toMatchObject({title:'My new title'});
  expect(await getThoughtApi().getThought(source.sourceId)).toMatchObject({status:'converted'});
});
it('uses one conversion receipt for live Undo, with no second task creation',async()=>{
  const source=await thought();
  history.replaceState({},'', '/?demo=0&flags=lineLook');
  publishAuth({id:'owner'});
  const convertToTask=vi.fn().mockResolvedValue({actionNo:419,record:{task:{id:'real',version:1},
    thought:{...source.thought,version:2,status:'converted',destinationId:'real'}}});
  setThoughtApiForTests({...createDemoThoughtApi(),mode:'live',convertToTask});
  const rpc=vi.fn().mockResolvedValue({data:{undone:419,as:420}});
  vi.spyOn(client,'liveClient').mockReturnValue({rpc} as unknown as ReturnType<typeof client.liveClient>);
  const done=await taskFromNote(source,source.title,crypto.randomUUID());
  expect(convertToTask).toHaveBeenCalledWith(source.sourceId,source.version,{title:source.title});
  expect(done.taskId).toBe('real');
  await done.undo();
  expect(rpc).toHaveBeenCalledExactlyOnceWith('undo_action',{p_user:'owner',p_no:419});
});
it('keeps the original capture, reuses its task operation and refuses deletion after a later edit',async()=>{
  const source=await note(),tasks=getTaskApi();
  const operationId=crypto.randomUUID();
  const done=await taskFromNote(source,'Check the map',operationId);
  const replay=await taskFromNote(source,'Check the map',operationId);
  expect(replay.taskId).toEqual(done.taskId);
  expect((await tasks.listTasks()).total).toBe(1);
  await done.undo();
  expect(await tasks.getTask(done.taskId)).toBeNull();
  expect(await getQuickCaptureApi().read!(source.sourceId)).toEqual(source.capture);
  const second=await taskFromNote(source,'Review chapter',crypto.randomUUID());
  await tasks.updateTask(second.taskId,1,{title:'Read chapter'});
  await expect(second.undo()).rejects.toThrow();
  expect((await tasks.getTask(second.taskId))?.title).toBe('Read chapter');
});
it('checks the note version and the account session before writing or undoing',async()=>{
  const source=await note();
  await expect(taskFromNote({...source,version:2},'Check',crypto.randomUUID())).rejects.toThrow(/changed/);
  const saved=await taskFromNote(source,'Check',crypto.randomUUID());
  history.replaceState({},'', '/?demo=1');
  await expect(saved.undo()).rejects.toThrow(/account changed/);
  expect(await createDemoTaskApi(true).getTask(saved.taskId)).toBeTruthy();
});
it('uses the full user-edited card, including reverse type, kind and tags, with a guarded deletion',async()=>{
  const api=new DemoAdapter(),source=await note(),input=card();
  vi.spyOn(adapters,'getApi').mockReturnValue(api);
  const saved=await cardFromNote(source,input);
  const {operationId,...fields}=input;
  expect(operationId).toBeTruthy();
  expect((await api.getCard(saved.noteNo)).note).toMatchObject({...fields,status:'active'});
  await saved.undo();
  expect((await api.getCard(saved.noteNo)).note.status).toBe('deleted');
  expect(await getQuickCaptureApi().read!(source.sourceId)).toEqual(source.capture);
});
it('accepts the same thought instant after the detail API normalizes its raw fractional timestamp',async()=>{
  const api=new DemoAdapter(),source=await thought();
  vi.spyOn(adapters,'getApi').mockReturnValue(api);
  vi.spyOn(getThoughtApi(),'getThought').mockResolvedValue({...source.thought!,createdAt:'2026-12-23T10:00:00.002Z'});
  const saved=await cardFromNote({...source,createdAt:'2026-12-23T10:00:00.002001+00:00'},card());
  expect((await api.getCard(saved.noteNo)).note.front).toBe('Which map is open?');
  await saved.undo();
  expect((await api.getCard(saved.noteNo)).note.status).toBe('deleted');
});
it('blocks a concurrent change between card preflight and status write in the demo adapter',async()=>{
  const api=new DemoAdapter(),source=await note();
  vi.spyOn(adapters,'getApi').mockReturnValue(api);
  const saved=await cardFromNote(source,card());
  const originalStatus=api.setNoteStatus.bind(api);
  vi.spyOn(api,'setNoteStatus').mockImplementationOnce(async(no,status,guard)=>{
    await api.updateNote(no,{back:'Changed after preflight'});
    return originalStatus(no,status,guard);
  });
  await expect(saved.undo()).rejects.toMatchObject({code:'conflict'});
  expect((await api.getCard(saved.noteNo)).note).toMatchObject({status:'active',back:'Changed after preflight'});
});
it('binds the live conditional status update to the intended version only when provided',async()=>{
  publishAuth({id:'owner'});
  const query={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),select:vi.fn().mockReturnThis(),
    single:vi.fn().mockResolvedValue({data:{id:'note'}})};
  const db={from:vi.fn().mockReturnValue(query),auth:{getUser:vi.fn().mockResolvedValue({data:{user:{id:'owner'}}})}};
  vi.spyOn(client,'liveClient').mockReturnValue(db as unknown as ReturnType<typeof client.liveClient>);
  const guard={noteId:'note',generation:authGeneration(),ownerId:authOwner(),expectedStatus:'active' as const};
  const api=new LiveAdapter();
  await api.setNoteStatus(5,'deleted',{...guard,expectedVersion:3});
  expect(query.eq).toHaveBeenCalledWith('version',3);
  expect(query.eq).toHaveBeenCalledWith('user_id','owner');
  expect(query.eq).toHaveBeenCalledWith('status','active');
  query.eq.mockClear();
  await api.setNoteStatus(5,'deleted',guard);
  expect(query.eq).not.toHaveBeenCalledWith('version',expect.anything());
});
