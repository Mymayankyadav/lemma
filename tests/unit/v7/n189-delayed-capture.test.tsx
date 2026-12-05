import React,{act,type ButtonHTMLAttributes,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import CaptureSheet from '../../../src/app/v7/CaptureSheet';
import {authOwner,publishAuth} from '../../../src/data/authBoundary';
import type {CardSearchPage,CreateNoteInput} from '../../../src/data';
import {taskInput,type CapturedTaskDraft} from '../../../src/features/tasks/taskDraft';
import type {CalendarBlockDraft} from '../../../src/features/calendar/block-sheet/blockDraft';
import type {CaptureKind} from '../../../src/app/v7/captureModel';

const f=vi.hoisted(()=>({zone:undefined as string|undefined,text:'',repair:false,
 projects:[] as {id:string;slug:string;title:string;status:string}[],
 navigate:vi.fn(),taskDraft:vi.fn(),createTask:vi.fn(),createBlock:vi.fn(),
 createNote:vi.fn(),searchCardsPage:vi.fn(),onClose:vi.fn()}));
const cardApi={createNote:f.createNote,searchCardsPage:f.searchCardsPage};
vi.mock('react-router',()=>({useNavigate:()=>f.navigate}));
vi.mock('../../../src/platform/share',()=>({peekCaptureText:()=>({id:1,text:f.text}),acknowledgeCaptureText:()=>{}}));
vi.mock('../../../src/platform/voice',()=>({useNativeVoice:()=>({available:false})}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('../../../src/data',async importOriginal=>({...await importOriginal<typeof import('../../../src/data')>(),getApi:()=>cardApi}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>f.repair}));
vi.mock('../../../src/data/hooks',()=>({
 useHome:()=>({data:{projects:f.projects}}),useSettings:()=>({data:f.zone?{timeZone:f.zone}:undefined}),
}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn()})}));
vi.mock('../../../src/data/study/calendarRange',()=>({useCalendarIdentity:()=>'',useCalendarRangeCache:()=>({refresh:vi.fn()})}));
vi.mock('../../../src/app/v7/LazyOverlay',()=>({
 OverlayFrame:({children,footer}:{children:ReactNode;footer:ReactNode})=><div>{children}{footer}</div>,
}));
vi.mock('../../../src/app/v7/calendarHandoff',()=>({
 openCalendarAfterSheet:(close:()=>void,open:()=>void)=>{close();open();},
}));
vi.mock('../../../src/features/tasks/v7/TaskSheetV7',()=>({
 default:({initialDraft}:{initialDraft:CapturedTaskDraft})=>{f.taskDraft(initialDraft);return <p>Task details</p>;},
}));
vi.mock('../../../src/features/calendar/block-sheet/BlockSheet',()=>({
 default:({draft,onPlaceInCalendar}:{draft:CalendarBlockDraft;onPlaceInCalendar:(draft:CalendarBlockDraft)=>void})=>
  <button onClick={()=>onPlaceInCalendar(draft)}>Place in Calendar</button>,
}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({createTask:f.createTask})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({createCalendarBlock:f.createBlock})}));
vi.mock('../../../src/ui/v7/components',()=>({
 Sheet:({children,footer}:{children:ReactNode;footer:ReactNode})=><div>{children}{footer}</div>,
 Button:({children,onClick,disabled}:ButtonHTMLAttributes<HTMLButtonElement>)=><button onClick={onClick} disabled={disabled}>{children}</button>,
 Segmented:()=>null,
}));
const deviceZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const ownerZone=deviceZone==='Asia/Kolkata'?'UTC':'Asia/Kolkata';
const now=new Date('2026-11-09T20:30:00.000Z');
let unmount:(()=>Promise<void>)|undefined;
async function mount(kind:CaptureKind,text:string){
 f.text=text;
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const draw=()=>act(async()=>root.render(<CaptureSheet onClose={f.onClose} initialKind={kind}/>));
 await draw();
 unmount=async()=>{await act(async()=>root.unmount());host.remove();};
 const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label)!;
 const click=(label:string)=>act(async()=>button(label).click());
 return {button,click,host,loaded:async()=>{f.zone=ownerZone;await draw();}};
}
beforeEach(()=>{
 vi.clearAllMocks();f.zone=undefined;f.repair=false;f.projects=[];
 history.replaceState({},'','/?demo=0');
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(now);
 f.createTask.mockResolvedValue({record:{id:'task',version:1}});
 f.createBlock.mockResolvedValue({record:{id:'block',version:1}});
});
afterEach(async()=>{await unmount?.();unmount=undefined;publishAuth(null);vi.useRealTimers();});
describe('N189: delayed owner settings never bind the device fallback zone',()=>{
 it('saves an unscheduled task immediately, but waits before expanding a draft that may acquire a time',async()=>{
  const ui=await mount('task','Local task');
  expect(ui.button('Add task').disabled).toBe(false);expect(ui.button('Add details').disabled).toBe(true);
  await ui.click('Add details');expect(f.navigate).not.toHaveBeenCalled();
  await ui.click('Add task');expect(f.createTask).toHaveBeenCalledWith(expect.objectContaining({title:'Local task',due:{kind:'none'}}));
 });
 it('binds the owner zone on expansion even when the task initially has no date',async()=>{
  const ui=await mount('task','Local task');
  await ui.loaded();await ui.click('Add details');
  expect(f.navigate).not.toHaveBeenCalled();
  const draft=f.taskDraft.mock.lastCall?.[0] as CapturedTaskDraft;
  expect(draft.zone).toBe(ownerZone);
  expect(taskInput({...draft.values,dueKind:'instant',dueDate:'2026-11-12',dueInstant:'2026-11-12T16:17'},draft.zone).due)
   .toEqual({kind:'instant',at:ownerZone==='UTC'?'2026-11-12T16:17:00.000Z':'2026-11-12T10:47:00.000Z'});
 });
 it.each(['save','expand'] as const)('blocks a bare block until owner settings load: %s',async mode=>{
  const ui=await mount('block','Read');
  expect(ui.button('Add block').disabled).toBe(true);expect(ui.button('Add details').disabled).toBe(true);
  await ui.click('Add block');await ui.click('Add details');expect(f.createBlock).not.toHaveBeenCalled();expect(f.navigate).not.toHaveBeenCalled();
  await ui.loaded();
  if(mode==='save'){await ui.click('Add block');expect(f.createBlock).toHaveBeenCalledWith(expect.objectContaining({title:'Read',timeZone:ownerZone}));}
  else{
   await ui.click('Add details');expect(f.navigate).not.toHaveBeenCalled();
   await ui.click('Place in Calendar');
   expect(f.navigate.mock.calls[0][1].state.calendarBlockDraft).toMatchObject({title:'Read',zone:ownerZone});
  }
 });
 it('waits before directly saving a timed task; then uses the owner civil day',async()=>{
  const ui=await mount('task','Call at 4pm');
  expect(ui.button('Add task').disabled).toBe(true);await ui.click('Add task');expect(f.createTask).not.toHaveBeenCalled();
  await ui.loaded();await ui.click('Add task');
  expect(f.createTask).toHaveBeenCalledWith(expect.objectContaining({due:{kind:'instant',at:ownerZone==='UTC'?'2026-11-09T16:00:00.000Z':'2026-11-10T10:30:00.000Z'}}));
 });
});

describe('N239: card Capture binds a delayed library result to the submitting session',()=>{
 const project=(owner:string)=>({id:'path-'+owner,slug:'proofs',title:'Proofs',status:'active'});
 const existingCardPage:CardSearchPage={rows:[{
  noteNo:1,front:'An existing card',type:'basic',kind:'other',projectSlug:'proofs',glyph:'∫',
  checkpointCode:null,due:null,status:'active',openComments:0,
 }],nextOffset:null};
 const draft='Private question :: Private proof';

 function delayedLibrary(){
  f.repair=true;publishAuth({id:'owner-a'});f.projects=[project('owner-a')];
  let resolve!: (page:CardSearchPage)=>void;
  const response=new Promise<CardSearchPage>(done=>{resolve=done;});
  f.searchCardsPage.mockImplementation(()=>{
   expect(authOwner()).toBe('owner-a');
   return response;
  });
  const saved:{owner:string|null;path:string;front:string}[]=[];
  f.createNote.mockImplementation(async (input:CreateNoteInput)=>{
   const owner=authOwner();
   const path=f.projects.find(item=>item.slug===input.projectSlug);
   saved.push({owner,path:path?.id??'',front:input.front});
   return {noteNo:2};
  });
  return {saved,finish:()=>act(async()=>resolve(existingCardPage))};
 }

 it.each(['owner-b','owner-a'])('keeps the old draft from writing after a new session for %s takes over',async owner=>{
  const {saved,finish}=delayedLibrary();
  const ui=await mount('card',draft);
  await ui.click('Add card');
  expect(f.searchCardsPage).toHaveBeenCalledExactlyOnceWith({query:'',offset:0});
  publishAuth(null);publishAuth({id:owner});f.projects=[project(owner)];
  await finish();
  expect(saved).toEqual([]);
  expect(ui.host.querySelector('[role="alert"]')?.textContent).toMatch(/account changed/i);
  expect(ui.host.querySelector('textarea')?.value).toBe('Private question');
  expect(f.onClose).not.toHaveBeenCalled();
  await ui.click('Add card');
  expect(f.createNote).not.toHaveBeenCalled();
 });

 it('saves through the original session after the library responds',async()=>{
  const {saved,finish}=delayedLibrary();
  const ui=await mount('card',draft);
  await ui.click('Add card');
  expect(saved).toEqual([]);
  await finish();
  expect(saved).toEqual([{owner:'owner-a',path:'path-owner-a',front:'Private question'}]);
  expect(f.createNote).toHaveBeenCalledExactlyOnceWith({projectSlug:'proofs',front:'Private question',back:'Private proof',type:'basic',kind:'other'});
  expect(f.onClose).toHaveBeenCalledOnce();
 });
});
