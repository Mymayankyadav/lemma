import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import PracticePage from '../../../src/features/practice/Page';
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));
import PracticeV7 from '../../../src/features/practice/v7/PracticeV7';
import {createDemoPracticeTopicApi} from '../../../src/data/practice-topics/demo';
import type {PracticeTopicApi} from '../../../src/data/practice-topics/contract';
vi.mock('../../../src/data/practice-topics',()=>({getPracticeTopicApi:()=>api}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:zone}}),useHome:()=>({data:{projects:[]}})}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>()=>{}}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
let queries:QueryClient;
let root:ReturnType<typeof createRoot>,host:HTMLElement,api:PracticeTopicApi,zone:string;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();localStorage.clear();api=createDemoPracticeTopicApi();queries=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
 zone='America/Los_Angeles';vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-10T07:50:00Z')});
});
afterEach(()=>{act(()=>root.unmount());host.remove();queries.clear();vi.useRealTimers();vi.unstubAllGlobals();});
async function render(){await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter><PracticeV7/></MemoryRouter></QueryClientProvider>));}
const title='Stokes by parts';
function row(){return [...host.querySelectorAll('li,article')].find(el=>el.textContent?.includes(title))!;}

async function press(label:string){
 const b=[...document.querySelectorAll<HTMLElement>('button,[role=radio]')].find(b=>b.getAttribute('aria-label')===label||b.textContent?.trim()===label);
 expect(b,label+', visible controls '+[...document.querySelectorAll('button')].map(b=>b.textContent).join('|')).toBeTruthy();
 await act(async()=>b!.click());
}
async function openRecord(){
 const topic=(await api.createTopic({title,cadence:{kind:'fixed_days',days:1}})).record;
 await render();await press('Practice '+title);
 const textarea=document.querySelector('dialog textarea') as HTMLTextAreaElement;
 expect(textarea).toBeTruthy();
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(textarea,'The base case follows by induction.');textarea.dispatchEvent(new Event('input',{bubbles:true}));});
 await press('Good');
 return topic;
}
it('closes a committed current Archive even when the list refresh fails',async()=>{
 const topic=(await api.createTopic({title,cadence:{kind:'fixed_days',days:1}})).record;
 await render();await press('Manage '+title);
 const archive=vi.spyOn(api,'archiveTopic');
 vi.spyOn(api,'listTopics').mockRejectedValueOnce(Error('Synthetic list unavailable'));
 await press('Archive topic');
 expect(archive).toHaveBeenCalledOnce();
 expect((await api.getTopic(topic.id))?.archivedAt).toBeTruthy();
 expect(document.querySelector('dialog[open]')).toBeNull();
 expect(document.querySelector('button[aria-label="Manage '+title+'"]')).toBeNull();
 expect(host.textContent).toContain('Synthetic list unavailable');
 await press('Refresh topics');
 expect(archive).toHaveBeenCalledOnce();
 expect(host.textContent).not.toContain('Synthetic list unavailable');
});

it('uses the acknowledged Void version for Archive in the same Manage sheet',async()=>{
 const created=(await api.createTopic({title,cadence:{kind:'fixed_days',days:2},nextDueDate:'2026-12-08'})).record;
 await api.recordPractice(created.id,created.version,{rating:3,response:'Checked the boundary term'});
 await render();await press('Manage '+title);
 const voidButton=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')?.startsWith('Void practice from '))!;
 expect(voidButton).toBeTruthy();await act(async()=>voidButton.click());
 const reverted=await api.getTopic(created.id);
 const archive=vi.spyOn(api,'archiveTopic');await press('Archive topic');
 expect(archive).toHaveBeenCalledWith(created.id,reverted!.version);
 const archived=await api.getTopic(created.id);
 expect(archived?.version).toBe(reverted!.version+1);expect(archived?.archivedAt).toBeTruthy();
});

it('retains the Void receipt and cadence draft when list and history refreshes fail',async()=>{
 const created=(await api.createTopic({title,cadence:{kind:'fixed_days',days:2},nextDueDate:'2026-12-08'})).record;
 await api.recordPractice(created.id,created.version,{rating:3,response:'Checked the boundary term'});
 await render();await press('Manage '+title);
 const field=document.querySelector('dialog input[type=number]') as HTMLInputElement;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,'5');field.dispatchEvent(new Event('input',{bubbles:true}));});
 vi.spyOn(api,'listTopics').mockRejectedValueOnce(Error('Synthetic topic refresh failed'));
 vi.spyOn(api,'listEvents').mockRejectedValueOnce(Error('Synthetic history refresh failed'));
 const voidButton=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')?.startsWith('Void practice from '))!;
 await act(async()=>voidButton.click());
 expect(document.querySelector('[aria-label="Practice history"]')?.textContent).toContain('Voided');
 expect(document.querySelector('dialog input[type=number]')).toBe(field);
 expect(field.value).toBe('5');
 await press('Refresh history');
 expect(document.querySelector('dialog')?.textContent).not.toContain('Could not refresh practice history.');
 expect(document.querySelector('dialog input[type=number]')).toBe(field);expect(field.value).toBe('5');
 const reverted=await api.getTopic(created.id);const update=vi.spyOn(api,'updateTopic');
 await press('Save cadence');
 expect(update).toHaveBeenCalledWith(created.id,reverted!.version,{cadence:{kind:'fixed_days',days:5}});
 expect((await api.getTopic(created.id))?.cadence).toEqual({kind:'fixed_days',days:5});
});

it('keeps the originating recording sheet mounted while its receipt is pending',async()=>{
 const topic=await openRecord();const record=api.recordPractice.bind(api);let release!:()=>void;
 const pending=vi.spyOn(api,'recordPractice').mockImplementation(async(...args)=>{
  const receipt=await record(...args);await new Promise<void>(resolve=>{release=resolve;});return receipt;
 });
 await press('Save');expect(pending).toHaveBeenCalledOnce();
 const dialog=document.querySelector('dialog')!;
 await act(async()=>{dialog.dispatchEvent(new Event('cancel',{bubbles:true,cancelable:true}));});
 expect(document.querySelector('dialog textarea')).toBeTruthy();
 await act(async()=>release());
 expect(document.querySelector('dialog textarea')).toBeNull();
 expect((await api.listEvents({topicId:topic.id})).items).toHaveLength(1);
});

function holdNextTopicList(){
 const read=api.listTopics.bind(api);
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const list=vi.spyOn(api,'listTopics').mockImplementationOnce(async query=>{
  const page=await read(query);
  await gate;
  return page;
 });
 return {list,release:()=>act(async()=>release())};
}

it('legacy history failure survives the parallel topic refresh and retry clears just the history error',async()=>{
 const topic=(await api.createTopic({title,cadence:{kind:'fixed_days',days:1}})).record;
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter><PracticePage/></MemoryRouter></QueryClientProvider>));
 await press('Practice '+title);
 const record=vi.spyOn(api,'recordPractice');
 const history=vi.spyOn(api,'listEvents').mockRejectedValueOnce(Error('History unavailable'));
 const refresh=holdNextTopicList();
 await press('Record practice');
 expect(record).toHaveBeenCalledOnce();
 expect(refresh.list).toHaveBeenCalledOnce();
 expect(history).toHaveBeenCalledOnce();
 expect(host.textContent).toContain('History unavailable');
 await refresh.release();
 expect(host.textContent).toContain('History unavailable');
 vi.spyOn(api,'archiveTopic').mockRejectedValueOnce(Error('Archive unavailable'));
 await press('Archive '+title);
 await press('Refresh history');
 expect(history).toHaveBeenCalledTimes(2);
 expect(refresh.list).toHaveBeenCalledOnce();
 expect(host.textContent).not.toContain('History unavailable');
 expect(host.textContent).toContain('Archive unavailable');
 expect(record).toHaveBeenCalledOnce();
 expect((await api.listEvents({topicId:topic.id})).items).toHaveLength(1);
});

it('current Restore failure survives an earlier recording refresh until Restore is retried',async()=>{
 const archived=await api.listTopics({archived:'archived'});
 const target=archived.items[0];
 const recorded=await openRecord();
 const record=vi.spyOn(api,'recordPractice');
 const restore=vi.spyOn(api,'restoreTopic').mockRejectedValueOnce(Error('Restore unavailable'));
 const refresh=holdNextTopicList();
 await press('Save');
 expect(record).toHaveBeenCalledOnce();expect(refresh.list).toHaveBeenCalledOnce();
 expect(document.querySelector('dialog textarea')).toBeNull();
 await press('Archived topics ('+archived.total+')');
 await press('Restore '+target.title);
 expect(restore).toHaveBeenCalledWith(target.id,target.version);
 expect(host.textContent).toContain('Restore unavailable');
 await refresh.release();
 expect(host.textContent).toContain('Restore unavailable');
 await press('Restore '+target.title);
 expect(restore).toHaveBeenCalledTimes(2);
 expect((await api.getTopic(target.id))?.archivedAt).toBeNull();
 expect(host.textContent).not.toContain('Restore unavailable');
 expect(record).toHaveBeenCalledOnce();
 expect((await api.listEvents({topicId:recorded.id})).items).toHaveLength(1);
});
