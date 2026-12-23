import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {MemoryRouter} from 'react-router';
import type {EditorValue} from '../../../src/features/cards/Editor';
import {createDemoThoughtApi} from '../../../src/data/parked-thoughts/demo';
import {getThoughtApi,setThoughtApiForTests} from '../../../src/data/parked-thoughts';
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo';
import {getQuickCaptureApi,setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {getTaskApi,setTaskApiForTests} from '../../../src/data/tasks';
import NotesPage from '../../../src/features/search/line/NotesPage';

const actions=vi.hoisted(()=>({done:vi.fn(),open:vi.fn(),pasted:vi.fn(),card:vi.fn(),cardUndo:vi.fn()}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'}})}));
vi.mock('../../../src/app/line/Page',()=>({LinePage:({children}:{children:ReactNode})=><main>{children}</main>}));
vi.mock('../../../src/app/line/doneCard',()=>({done:actions.done}));
vi.mock('../../../src/app/line/barText',()=>({openBar:actions.open}));
vi.mock('../../../src/features/search/line/noteReadings',async original=>{
  const actual=await original<typeof import('../../../src/features/search/line/noteReadings')>();
  return {...actual,openNotesReading:actions.pasted};
});
vi.mock('../../../src/features/search/line/noteActions',async original=>{
  const actual=await original<typeof import('../../../src/features/search/line/noteActions')>();
  return {...actual,cardFromNote:actions.card};
});
vi.mock('../../../src/ui/line',async original=>{
  const actual=await original<typeof import('../../../src/ui/line')>();
  return {...actual,Sheet:({title,children,footer,onClose}:{title:ReactNode;children:ReactNode;footer?:ReactNode;onClose:()=>void})=>
    <section role="dialog"><h2>{title}</h2>{children}{footer}<button onClick={onClose}>Close</button></section>};
});
vi.mock('../../../src/features/cards/v7/CardEditorSheet',()=>({CardEditorSheet:({draft,onSubmit}:{draft:{front:string;back:string};onSubmit:(value:EditorValue)=>void})=>
  <section role="dialog"><h2>New card</h2><p>{draft.front}</p><button onClick={()=>onSubmit({front:draft.front,back:'An answer',
    projectSlug:'topology',type:'reverse',kind:'example',tags:['proof'],checkpointCode:'OPEN',operationId:'4f2f650d-7eaa-40eb-8ce7-a65c4d01839f'})}>Create card</button></section>}));

const original=location.href;
const id=(n:number)=>'c0000000-0000-4000-8000-'+String(n).padStart(12,'0');
function seed(count=100){
  const base=Array.from({length:count},(_,index)=>({id:id(index),createdAt:new Date(Date.UTC(2026,11,23,8,index)).toISOString(),
    status:'open',version:1,resolvedAt:null}));
  const thoughts=base.map((row,i)=>({...row,text:(i===1?'Needle ':'Thought ')+i+'\nThe complete second line '+i,
    studyEntryId:i%2?'focus':null,destinationKind:null,destinationId:null,updatedAt:row.createdAt}));
  const captures=base.map((row,i)=>({...row,body:(i===97?'Needle ':'Saved ')+i,outcome:null,
    attachments:i%2?[{id:id(i+1000),name:'Image '+i,bytes:4,mime:'image/png'}]:[]}));
  sessionStorage.setItem('lemma.v6.demo.parked-thoughts.v1',JSON.stringify({schema:1,thoughts}));
  sessionStorage.setItem('lemma.v7.demo.quick-captures.v1',JSON.stringify(captures));
}
(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let host:HTMLDivElement,root:Root;
const view=(path='/more/notebook')=>act(async()=>{root.render(<MemoryRouter initialEntries={[path]}><NotesPage/></MemoryRouter>);});
const rows=()=>host.querySelectorAll('.ln-kept-row');
const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>('button')].find(node=>(node.getAttribute('aria-label')??node.textContent)?.trim()===label);
const click=(label:string)=>act(async()=>{const target=button(label);expect(target).toBeTruthy();target!.click();});
const menu=()=>click('Make it a task, a card, or drop it');
beforeEach(()=>{
  sessionStorage.clear();localStorage.clear();vi.clearAllMocks();
  history.replaceState({},'','/?demo=first-use&flags=lineLook');
  seed(0);
  setThoughtApiForTests(createDemoThoughtApi());setQuickCaptureApiForTests(createDemoQuickCaptureApi());setTaskApiForTests(createDemoTaskApi(true));
  actions.pasted.mockReturnValue(true);actions.open.mockReturnValue(true);
  actions.cardUndo.mockResolvedValue(undefined);actions.card.mockResolvedValue({noteNo:7001,undo:actions.cardUndo});
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:vi.fn().mockResolvedValue(undefined),readText:vi.fn()}});
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();setThoughtApiForTests(null);setQuickCaptureApiForTests(null);setTaskApiForTests(null);
  history.replaceState({},'',original);sessionStorage.clear();localStorage.clear();vi.restoreAllMocks();
});

it('shows 200 mixed notes in four real pages and opens the complete text',async()=>{
  seed();await view();
  await vi.waitFor(()=>expect(rows()).toHaveLength(50));
  expect(host.querySelector('.ln-kept-words strong')?.textContent).toBe('Thought 99');
  for(const count of [100,150,200]){
    await click('Show more');
    await vi.waitFor(()=>expect(rows()).toHaveLength(count));
  }
  expect(button('Show more')).toBeUndefined();
  await act(async()=>{host.querySelector<HTMLButtonElement>('.ln-kept-open')!.click();});
  expect(host.querySelector('[role="dialog"] p')?.textContent).toBe('Thought 99\nThe complete second line 99');
});
it('searches both note sources and gives the bar its local-search prefix',async()=>{
  seed();await view('/more/notebook?q=needle');
  await vi.waitFor(()=>expect(rows()).toHaveLength(2));
  expect(host.textContent).toContain('Needle 97');expect(host.textContent).toContain('Needle 1');
  await click('Search notes');
  expect(actions.open).toHaveBeenCalledExactlyOnceWith('find in notes: ');
});
it('keeps Leave them after reopening without writing any tasks',async()=>{
  const thoughts=getThoughtApi();await thoughts.createThought({text:'Call Mum'});await thoughts.createThought({text:'Read chapter 2'});
  await view();await click('Leave them');
  expect(button('Leave them')).toBeUndefined();await act(async()=>root.unmount());root=createRoot(host);
  await view();await vi.waitFor(()=>expect(rows()).toHaveLength(2));
  expect(button('Leave them')).toBeUndefined();expect((await getTaskApi().listTasks()).total).toBe(0);
});
it('opens pasted readings for task-like notes and waits for confirmation',async()=>{
  await getThoughtApi().createThought({text:'Call Mum'});await getThoughtApi().createThought({text:'Read chapter 2'});
  await view();await click('Make them tasks');
  expect(actions.pasted).toHaveBeenCalledOnce();
  expect(actions.pasted.mock.calls[0][0].split('\n').sort()).toEqual(['todo: Call Mum','todo: Read chapter 2']);
  expect((await getTaskApi().listTasks()).total).toBe(0);
});
it('converts a parked thought only after its reading and restores it with Undo',async()=>{
  const {record}=await getThoughtApi().createThought({text:'Read the proof'});await view();
  await menu();await click('Something to do from it');
  expect((await getTaskApi().listTasks()).total).toBe(0);
  await act(async()=>{const input=host.querySelector('textarea')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,'Read one proof');
    input.dispatchEvent(new Event('input',{bubbles:true}));});
  await click('Keep this task');
  await vi.waitFor(()=>expect(actions.done).toHaveBeenCalledWith(expect.objectContaining({title:'Task kept',onUndo:expect.any(Function)})));
  expect((await getTaskApi().listTasks()).items[0].title).toBe('Read one proof');
  expect((await getThoughtApi().getThought(record.id))?.status).toBe('converted');
  const undo=actions.done.mock.calls.find(([receipt])=>receipt.title==='Task kept')![0].onUndo;
  await act(async()=>{undo();});
  await vi.waitFor(()=>expect(rows()).toHaveLength(1));
  expect((await getTaskApi().listTasks()).total).toBe(0);
});
it('passes the full card editor choices through and offers the real card Undo',async()=>{
  await getThoughtApi().createThought({text:'Which map is open?'});await view();
  await menu();await click('A card from it');expect(actions.card).not.toHaveBeenCalled();
  await click('Create card');
  await vi.waitFor(()=>expect(actions.card).toHaveBeenCalledWith(expect.objectContaining({text:'Which map is open?'}),expect.objectContaining({
    front:'Which map is open?',back:'An answer',type:'reverse',kind:'example',tags:['proof'],checkpointCode:'OPEN',projectSlug:'topology'})));
  await act(async()=>{actions.done.mock.calls.find(([receipt])=>receipt.title==='Card kept')![0].onUndo();});
  expect(actions.cardUndo).toHaveBeenCalledOnce();
});
it('copies the complete text, never reads the clipboard and provides no clipboard Undo',async()=>{
  await getThoughtApi().createThought({text:'First line\nEvery word on the next line'});await view();
  await menu();await click('Copy');
  await vi.waitFor(()=>expect(actions.done).toHaveBeenCalledWith(expect.objectContaining({title:'Copied'})));
  expect(navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith('First line\nEvery word on the next line');
  expect(navigator.clipboard.readText).not.toHaveBeenCalled();
  expect(actions.done.mock.calls.find(([receipt])=>receipt.title==='Copied')![0].onUndo).toBeUndefined();
});
it('drops a capture from list and search, keeps its file, and reopens its exact version',async()=>{
  const capture=await getQuickCaptureApi().save({id:crypto.randomUUID(),body:'A kept drawing',files:[{id:crypto.randomUUID(),name:'Proof.png',file:new Blob(['file'],{type:'image/png'})}]});
  await view('/more/notebook?q=drawing');await menu();
  await click('Drop');
  await vi.waitFor(()=>expect(rows()).toHaveLength(0));
  expect(await getQuickCaptureApi().read!(capture.id)).toMatchObject({status:'dismissed',version:2,attachments:capture.attachments});
  await act(async()=>{actions.done.mock.calls.find(([receipt])=>receipt.title==='Dropped')![0].onUndo();});
  await vi.waitFor(()=>expect(rows()).toHaveLength(1));
  expect(await getQuickCaptureApi().read!(capture.id)).toMatchObject({status:'open',version:3,attachments:capture.attachments});
});
