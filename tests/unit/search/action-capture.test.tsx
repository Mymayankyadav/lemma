import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {recentSession} from '../../../src/ui/v7/recentScope';
import {publishAuth} from '../../../src/data/authBoundary';
import {getTaskApi,setTaskApiForTests} from '../../../src/data/tasks';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {getQuickCaptureApi,setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo';
import {Intake,webInputs} from '../../../src/data/attachments/intake';
import {createActionRequest} from '../../../src/features/search/actionRegistry';
import {InlineCapture} from '../../../src/features/search/InlineCapture';
import {restoreDraft,unsavedDrafts} from '../../../src/features/search/captureDraft';

let root:Root,host:HTMLElement,client:QueryClient;
const finish=vi.fn(),busyChanged=vi.fn();
const editor=()=>host.querySelector<HTMLTextAreaElement>('textarea')!;
async function show(text:string,kind:'note'|'task'='note',intake?:Intake) {
  const session=recentSession(),state={scope:'all',session,revision:1} as const;
  const request=createActionRequest({kind:'capture',captureKind:kind,text},{...state,current:()=>state},{
    paths:[],read:vi.fn(),attachmentRefs:intake?.get().items.map(item=>item.ref)??[],
  });
  const result=await request.resolve();
  if(result?.kind!=='CaptureDraft')throw Error('No capture');
  await act(async()=>root.render(<QueryClientProvider client={client}>
    <InlineCapture result={result} request={request} session={session} query={kind+' '+text}
      intake={intake} busyChanged={busyChanged} finish={finish} reviewCapture={vi.fn()}/>
  </QueryClientProvider>));
}
async function edit(value:string) {
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(editor(),value);
    editor().dispatchEvent(new Event('input',{bubbles:true}));
  });
}
async function tap(label:string,twice=false) {
  const button=[...host.querySelectorAll('button')].find(b=>b.textContent===label)!;
  await act(async()=>{button.click();if(twice)button.click();});
}
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  history.replaceState({},'','/?demo=1&flags=universalSearch,actionBar,fileIntake');
  localStorage.clear();sessionStorage.clear();publishAuth({id:'owner-a'});
  setQuickCaptureApiForTests(createDemoQuickCaptureApi());setTaskApiForTests(createDemoTaskApi());
  host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();client.clear();
  vi.restoreAllMocks();publishAuth(null);setTaskApiForTests(null);setQuickCaptureApiForTests(null);
});

it('keeps multiline text verbatim across a type switch, Enter, double save and Undo',async()=>{
  await show('first');
  const text='first\n  tomorrow  ';
  await edit(text);await tap('Task');expect(editor().value).toBe(text);
  expect(host.textContent).toContain('Open in editor');
  await tap('Note');
  const api=getQuickCaptureApi(),save=vi.spyOn(api,'save');
  await act(async()=>{editor().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));});
  expect(save).not.toHaveBeenCalled();await tap('Save note',true);
  expect(save).toHaveBeenCalledOnce();expect(host.querySelector('.bar-verbatim')?.textContent).toBe(text);
  expect((await api.listOpen()).total).toBe(1);
  await tap('Undo');expect(editor().value).toBe(text);expect((await api.listOpen()).total).toBe(0);
});
it('retains the stable capture ID and attachment IDs when retrying identical files',async()=>{
  const draft=new Intake();
  draft.add(webInputs([new File(['input'],'one.pdf',{type:'application/pdf'}),new File(['source'],'two.md',{type:'text/markdown'})]));
  await show('Read these','note',draft);
  const api=getQuickCaptureApi(),save=vi.spyOn(api,'save').mockRejectedValueOnce(Error('lost'));
  await tap('Save note');expect(host.textContent).toContain('Not saved — try again');
  await tap('Save note');expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0][0]).toEqual(save.mock.calls[1][0]);
  const item=(await api.listOpen()).items[0];
  expect(item.attachments.map(f=>f.name)).toEqual(['one.pdf','two.md']);
  await tap('Undo');expect(draft.get().items).toHaveLength(2);
});
it('reads an open capture after a dropped response and blocks Undo when the version changed',async()=>{
  await show('Only once');
  const api=getQuickCaptureApi(),write=api.save.bind(api);
  const save=vi.spyOn(api,'save').mockImplementation(async input=>{await write(input);throw Error('lost');});
  const discard=vi.spyOn(api,'discard');
  await tap('Save note',true);expect(save).toHaveBeenCalledOnce();expect(host.textContent).toContain('Just now');
  const result=await api.listOpen();expect(result.total).toBe(1);result.items[0].version++;
  vi.spyOn(api,'listOpen').mockResolvedValue(result);
  await tap('Undo');expect(discard).not.toHaveBeenCalled();expect(host.textContent).toContain('This note changed. Open it to review.');
});
it('uses the exact task receipt after a lost response, never a matching title',async()=>{
  await show('Read','task');
  const api=getTaskApi(),first=(await api.createTask({title:'Read'})).record,write=api.createTask.bind(api);
  const create=vi.spyOn(api,'createTask').mockImplementation(async input=>{await write(input);throw Error('lost');});
  const read=vi.spyOn(api,'createdTask');
  await tap('Save task',true);expect(create).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledWith(create.mock.calls[0][0].operationId);
  expect(host.textContent).toContain('Saved in Tasks');expect(host.querySelector('.bar-verbatim')?.textContent).toBe('Read');
  await tap('Undo');expect(await api.getTask(first.id)).toEqual(first);
  expect(await api.getTask(create.mock.calls[0][0].operationId!)).toBeNull();
});
it('keeps unsaved edits in the owner session and clears them on account rotation',async()=>{
  await show('original');await edit('private edits');
  expect(JSON.stringify([localStorage,sessionStorage,history.state])).not.toContain('private edits');
  await act(async()=>root.unmount());root=createRoot(host);await show('original');
  expect(editor().value).toBe('private edits');
  publishAuth({id:'owner-b'});
  expect(restoreDraft(recentSession(),'note original','note','original',[]).text).toBe('original');
});
it('keeps date words literal unless the owner chooses scheduling in the task editor',async()=>{
  await show('Read tomorrow','task');
  expect(host.textContent).toContain('Save task');await edit('Read due tomorrow');
  expect(host.textContent).toContain('Open in editor');expect(host.textContent).not.toContain('Save task');
});

it('keeps a note if a concurrent resolution wins after the open-list check',async()=>{
  await show('Review');
  const api=getQuickCaptureApi(),discard=vi.spyOn(api,'discard');
  const conditional=vi.spyOn(api,'undoCreate').mockResolvedValue('changed');
  await tap('Save note');
  const note=(await api.listOpen()).items[0];
  await tap('Undo');
  expect(conditional).toHaveBeenCalledExactlyOnceWith(note);
  expect(discard).not.toHaveBeenCalled();
  expect(host.textContent).toContain('This note changed. Open it to review.');
  expect((await api.listOpen()).items[0]).toEqual(note);
});

it('puts the text back when the reply to a completed Undo is lost',async()=>{
  const files=new Intake();
  files.add(webInputs([new File(['input'],'one.pdf',{type:'application/pdf'})]));
  await show('Only copy\nsecond line','note',files);
  const api=getQuickCaptureApi(),remove=api.undoCreate!.bind(api);
  vi.spyOn(api,'undoCreate').mockImplementation(async receipt=>{await remove(receipt);throw Error('lost');});
  await tap('Save note');await tap('Undo');
  expect((await api.listOpen()).total).toBe(0);
  expect(editor().value).toBe('Only copy\nsecond line');
  expect(files.get().items).toHaveLength(1);
  await tap('Save note');expect((await api.listOpen()).items[0].body).toBe('Only copy\nsecond line');
});
it('keeps the text and allows another try while the Undo result cannot be read',async()=>{
  await show('Only copy');
  const api=getQuickCaptureApi(),remove=api.undoCreate!.bind(api);
  const undo=vi.spyOn(api,'undoCreate').mockImplementation(async receipt=>{await remove(receipt);throw Error('lost');});
  const read=vi.spyOn(api,'read').mockRejectedValue(Error('offline'));
  await tap('Save note');await tap('Undo');
  expect(host.textContent).toContain('Could not undo. Try again.');expect(host.textContent).not.toContain('Open it to review');
  await tap('Done');expect(finish).toHaveBeenCalledOnce();
  expect(unsavedDrafts(recentSession()).map(draft=>draft.text)).toEqual(['Only copy']);
  read.mockRestore();
  await tap('Undo');expect(undo).toHaveBeenCalledOnce();
  expect(editor().value).toBe('Only copy');expect((await api.listOpen()).total).toBe(0);
});
it('does not treat a note that was sorted meanwhile as gone',async()=>{
  await show('Sorted');
  const api=getQuickCaptureApi();
  await tap('Save note');
  const note=(await api.listOpen()).items[0];
  vi.spyOn(api,'listOpen').mockResolvedValue({items:[],total:0});
  vi.spyOn(api,'read').mockResolvedValue({...note,status:'done',version:2});
  await tap('Undo');
  expect(host.textContent).toContain('This note changed. Open it to review.');
  expect(host.querySelector('.bar-verbatim')?.textContent).toBe('Sorted');
});
it('puts a task title back when the reply to a completed Undo is lost',async()=>{
  await show('Read','task');
  const api=getTaskApi(),remove=api.deleteTask.bind(api);
  vi.spyOn(api,'deleteTask').mockImplementation(async(id,version)=>{await remove(id,version);throw Error('lost');});
  await tap('Save task');await tap('Undo');
  expect(editor().value).toBe('Read');
});
it('opens a two-line task in the editor with a space where the line broke',async()=>{
  await import('../../../src/features/tasks/v7/TaskSheetV7');
  await show('Buy milk\nand eggs','task');
  await tap('Open in editor');
  const title=()=>[...document.querySelectorAll('input')].find(input=>input.value.startsWith('Buy milk'))?.value;
  await act(async()=>{await vi.waitFor(()=>expect(title()).toBeTruthy());});
  expect(title()).toBe('Buy milk and eggs');
  expect(editor().value).toBe('Buy milk\nand eggs');
});
it('marks a type the bar cannot open and lets the editor save it as Quick capture does',async()=>{
  const files=new Intake();
  files.add(webInputs([new File(['letter'],'letter.docx',{type:'application/msword'})]));
  await show('Keep the letter','note',files);
  expect(host.textContent).toContain('Lemma cannot open this type');
  expect(host.textContent).toContain('Open in editor');expect(host.textContent).not.toContain('Save note');
});
