import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import TimeLog from '../../../src/features/time-log/Page';

const fx=vi.hoisted(()=>({zone:'UTC',api:{listStudyEntries:vi.fn()}}));
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));
vi.mock('../../../src/flags',()=>({isFlagOn:()=>true}));
vi.mock('../../../src/data',()=>({getApi:()=>({listProjects:async()=>[]})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>fx.api}));
vi.mock('../../../src/data/hooks',()=>({
 useSettings:()=>({data:{timeZone:fx.zone},isPending:false}),
 useProjects:()=>({data:[]}),useProject:()=>({data:null}),useSubjects:()=>({data:[]}),useSessions:()=>({data:[]}),
}));

afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.clearAllMocks();});

it.each([
 ['America/Los_Angeles','2026-11-30T08:00:00.000Z','2026-12-07T08:00:00.000Z','2026-12-06'],
 ['UTC','2026-12-07T00:00:00.000Z','2026-12-14T00:00:00.000Z','2026-12-07'],
])('uses the owner %s week and manual date on the rollback route',async(zone,start,end,today)=>{
 vi.stubEnv('TZ','UTC');fx.zone=zone;fx.api.listStudyEntries.mockResolvedValue([]);
 vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-07T01:00:00Z')});
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 const host=document.body.appendChild(document.createElement('div'));const root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/log']}><TimeLog/></MemoryRouter>));
  await vi.waitFor(()=>expect(fx.api.listStudyEntries).toHaveBeenCalledWith({start,end}));
  await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Add time')!.click());
  const field=document.querySelector<HTMLInputElement>('form[aria-label="Manual time entry"] input[type=date]');
  expect(field?.value).toBe(today);
 }finally{await act(async()=>root.unmount());host.remove();}
});
