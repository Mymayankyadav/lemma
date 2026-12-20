import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import V7CalendarDay from '../../../src/features/calendar/v7/V7CalendarDay';
import {calendarTransitionChunk} from '../../../src/features/calendar/v7/transitionChunk';

// OS-F9 (Owner's screen recording, 13 Dec 2026): Calendar's Day view kept its grey skeleton. The due rows and overdue
// tasks are secondary reads; when they never answer (a request that hangs in a WebView) the day must still show.
const never=()=>new Promise<never>(()=>{});
const api=vi.hoisted(()=>({listCalendarBlocks:vi.fn()}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({mode:'demo',listStudyEntries:async()=>[],updateCalendarBlock:vi.fn(),...api})}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:{timeZone:'UTC'}})}));
vi.mock('../../../src/data/adaptive/atlas-api',()=>({useAtlasModel:()=>({data:null})}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('../../../src/features/calendar/v7/overdue',()=>({
 useOverdueSummary:()=>({tasks:0,deadlines:0,topics:0,total:0}),
 overdueSummary:()=>({tasks:0,deadlines:0,topics:0,total:0}),
}));
vi.mock('../../../src/features/calendar/deadlines/load',()=>({loadCalendarDues:()=>never()}));
vi.mock('../../../src/features/planner/readTasks',()=>({readTasks:()=>never()}));
vi.mock('../../../src/features/calendar/block-sheet/BlockSheetActions',()=>({default:()=>null}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));

const block:CalendarBlockRecord={id:'grace-block',title:'Reading',kind:'study',status:'planned',version:1,
 startsAt:'2000-01-03T09:00:00.000Z',endsAt:'2000-01-03T10:00:00.000Z',timeZone:'UTC'};
let root:Root,host:HTMLDivElement,queries:QueryClient;
beforeAll(async()=>{await calendarTransitionChunk.read();});
beforeEach(()=>{
 setSurfaceBeta(true);api.listCalendarBlocks.mockReset();api.listCalendarBlocks.mockResolvedValue([block]);
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 host=document.body.appendChild(document.createElement('div'));
 root=createRoot(host);queries=new QueryClient({defaultOptions:{queries:{gcTime:0,retry:false}}});
});
afterEach(async()=>{await act(async()=>root.unmount());queries.clear();host.remove();setSurfaceBeta(false);});

it('shows the day although the due rows and overdue tasks never answer',async()=>{
 await act(async()=>root.render(<QueryClientProvider client={queries}>
  <MemoryRouter initialEntries={['/calendar?view=day&date=2000-01-03']}><V7CalendarDay/></MemoryRouter>
 </QueryClientProvider>));
 await vi.waitFor(()=>expect(api.listCalendarBlocks).toHaveBeenCalled());
 // The schedule itself has answered; only the secondary reads hang.
 await vi.waitFor(()=>{
  expect(host.querySelector('[data-calendar-block="grace-block"]')).not.toBeNull();
  expect(host.querySelector('.v7-cal-skeleton')).toBeNull();
 },{timeout:4000,interval:100});
});
