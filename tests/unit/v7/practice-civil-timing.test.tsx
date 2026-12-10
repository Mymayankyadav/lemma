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
it('updates the topic due badge after owner midnight and window resume',async()=>{
 await api.createTopic({title,nextDueDate:'2026-12-10',cadence:{kind:'fixed_days',days:1}});
 await render();console.log('before midnight',row()?.textContent);expect(row().textContent).toContain('In 1 day');
 vi.setSystemTime(new Date('2026-12-10T08:10:00Z'));
 await act(async()=>{window.dispatchEvent(new Event('focus'));});
 console.log('after midnight',row().textContent);
 expect(row().textContent).toMatch(/due today/i);
});
it.each(['America/Los_Angeles','UTC'])('formats last practice using the same owner date as the badge (%s)',async tz=>{
 zone=tz;vi.setSystemTime(new Date('2026-12-10T20:00:00Z'));
 const topic=(await api.createTopic({title,nextDueDate:'2026-12-09',cadence:{kind:'fixed_days',days:1}})).record;
 await api.recordPractice(topic.id,topic.version,{occurredAt:'2026-12-10T07:15:00Z',rating:3});
 await render();
 const value=row()?.textContent;console.log(tz,value);
 expect(value).toContain(tz==='UTC'?'Last practised today':'Last practised yesterday');
});

it('a remounted Practice screen uses the new civil day after midnight',async()=>{
 await api.createTopic({title,nextDueDate:'2026-12-10'});
 await render();expect(row().textContent).toContain('In 1 day');
 vi.setSystemTime(new Date('2026-12-10T08:10:00Z'));
 await act(async()=>root.render(null));await render();
 expect(row().textContent).toMatch(/due today/i);
});
it('legacy task list evaluates date-only practice deadlines in the settings zone',async()=>{
 await api.createTopic({title,nextDueDate:'2026-12-09'});
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter><PracticePage/></MemoryRouter></QueryClientProvider>));
 const section=[...host.querySelectorAll('li,article')].find(el=>el.textContent?.includes(title));
 console.log('legacy at Dec9 23:50 local',section?.textContent??host.textContent);
 expect(section?.textContent).toContain('Due today');
});
