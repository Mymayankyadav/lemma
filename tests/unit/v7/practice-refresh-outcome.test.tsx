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
it.each([false,true])('acknowledged practice is reported as saved when the subsequent list refresh fails=%s',async fails=>{
 const topic=await openRecord();
 const old=api.listTopics.bind(api);let once=fails;
 vi.spyOn(api,'listTopics').mockImplementation(async query=>{if(once){once=false;throw Error('Synthetic refresh offline');}return old(query);});
 await press('Save');
 const events=await api.listEvents({topicId:topic.id});
 expect(events.items.map(e=>e.response)).toEqual(['The base case follows by induction.']);
 const stillOpen=!!document.querySelector('dialog textarea');
 if(stillOpen)await press('Save');
 const result=(await api.listEvents({topicId:topic.id})).items;
 console.log('refresh failure',fails,'recording form remains',stillOpen,'after retry',document.querySelector('main [role=alert]')?.textContent,'durable events',result.length);
 expect(result).toHaveLength(1);
 expect(stillOpen).toBe(false);
});
it('a rejected record keeps the text available and a later genuine retry saves once',async()=>{
 const topic=await openRecord();
 vi.spyOn(api,'recordPractice').mockRejectedValueOnce(Error('Synthetic write failed'));
 await press('Save');
 expect((document.querySelector('dialog textarea') as HTMLTextAreaElement).value).toBe('The base case follows by induction.');
 expect((await api.listEvents({topicId:topic.id})).items).toHaveLength(0);
 await press('Save');
 expect(document.querySelector('dialog textarea')).toBeNull();
 expect((await api.listEvents({topicId:topic.id})).items).toHaveLength(1);
});
it.each([false,true])('legacy Archive reports a successful write even when the topic list fails=%s',async fails=>{
 const topic=(await api.createTopic({title,cadence:{kind:'fixed_days',days:1}})).record;
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter><PracticePage/></MemoryRouter></QueryClientProvider>));
 await press('Practice '+title);
 if(fails)vi.spyOn(api,'listTopics').mockRejectedValueOnce(Error('Synthetic list unavailable'));
 await press('Archive '+title);
 expect((await api.getTopic(topic.id))?.version).toBe(2);
 expect((await api.getTopic(topic.id))?.archivedAt).toBeTruthy();
 expect([...host.querySelectorAll('[role=status]')].some(el=>el.textContent==='Topic archived')).toBe(true);
 expect(document.querySelector('button[aria-label="Archive '+title+'"]')).toBeNull();
});
