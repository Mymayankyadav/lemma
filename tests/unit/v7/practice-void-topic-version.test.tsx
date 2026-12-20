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
it.each(['current','rollback'])('uses the topic version returned by an acknowledged void for the next %s edit',async layout=>{
 const created=(await api.createTopic({title,cadence:{kind:'fixed_days',days:2},nextDueDate:'2026-12-08'})).record;
 const saved=(await api.recordPractice(created.id,created.version,{rating:3,response:'Checked the boundary term'})).record;
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter>{layout==='current'?<PracticeV7/>:<PracticePage/>}</MemoryRouter></QueryClientProvider>));
 await press((layout==='current'?'Manage ':'Practice ')+title);
 const field=(layout==='current'?document.querySelector('dialog input[type=number]'):document.querySelector('[aria-label="Cadence days"]')) as HTMLInputElement;
 expect(field).toBeTruthy();await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,'5');field.dispatchEvent(new Event('input',{bubbles:true}));});
 const voidButton=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')?.startsWith('Void practice from '))!;
 expect(voidButton).toBeTruthy();
 await act(async()=>voidButton.click());
 const reverted=await api.getTopic(created.id);
 expect(reverted?.version).toBe(saved.topic.version+1);
 expect(reverted?.nextDueDate).toBe('2026-12-08');
 expect((await api.listEvents({topicId:created.id,includeVoided:true})).items[0].voidedAt).toBeTruthy();
 const attempted=vi.spyOn(api,'updateTopic');
 expect(field.value).toBe('5');
 await press('Save cadence');
 const after=await api.getTopic(created.id);
 console.log(layout,'actual topic version after void',reverted?.version,'next command version',attempted.mock.calls[0]?.[1],'persisted cadence',after?.cadence,'alert',document.querySelector('[role=alert]')?.textContent);
 expect(after?.cadence).toEqual({kind:'fixed_days',days:5});expect(after?.version).toBe(reverted!.version+1);
},20_000);
