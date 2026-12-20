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
async function render(legacy:boolean){await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter>{legacy?<PracticePage/>:<PracticeV7/>}</MemoryRouter></QueryClientProvider>));}
const title='Stokes by parts';
function row(){return [...host.querySelectorAll('li,article')].find(el=>el.textContent?.includes(title))!;}

async function press(label:string){
 const b=[...document.querySelectorAll<HTMLElement>('button,[role=radio]')].find(b=>b.getAttribute('aria-label')===label||b.textContent?.trim()===label);
 expect(b,label+', visible controls '+[...document.querySelectorAll('button')].map(b=>b.textContent).join('|')).toBeTruthy();
 await act(async()=>b!.click());
}
async function openRecord(legacy:boolean){
 const topic=(await api.createTopic({title,cadence:{kind:'fixed_days',days:1}})).record;
 await render(legacy);await press('Practice '+title);
 const textarea=document.querySelector(legacy?'form textarea':'dialog textarea') as HTMLTextAreaElement;
 expect(textarea).toBeTruthy();
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(textarea,'The base case follows by induction.');textarea.dispatchEvent(new Event('input',{bubbles:true}));});
 if(legacy){
  const rating=document.querySelector<HTMLSelectElement>('form select')!;
  await act(async()=>{rating.value='3';rating.dispatchEvent(new Event('change',{bubbles:true}));});
 }else await press('Good');
 return topic;
}

it.each([false,true])('practice never discards a newer note accepted while its receipt is pending, legacy %s',async legacy=>{
 const topic=await openRecord(legacy),record=api.recordPractice.bind(api);let release!:()=>void;
 vi.spyOn(api,'recordPractice').mockImplementationOnce(async(...args)=>{
  const receipt=await record(...args);await new Promise<void>(resolve=>{release=resolve;});return receipt;
 });
 await press(legacy?'Record practice':'Save');
 const submitted=(await api.listEvents({topicId:topic.id})).items[0].response;
 expect(submitted).toBe('The base case follows by induction.');
 const field=()=>document.querySelector<HTMLTextAreaElement>(legacy?'form textarea':'dialog textarea');
 const available=!!field()&&!field()!.matches(':disabled')&&!field()!.closest('[inert]')&&!field()!.readOnly;
 const newer='The base case uses the empty basis.';
 if(available)await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),newer);field()!.dispatchEvent(new Event('input',{bubbles:true}));expect(field()?.value).toBe(newer);});
 await act(async()=>release());
 const saved=(await api.listEvents({topicId:topic.id})).items[0].response;
 console.log('Practice edit accepted',available,'next local',field()?.value,'persisted',saved);
 if(available)expect(field()?.value===newer||saved===newer).toBe(true);
});
