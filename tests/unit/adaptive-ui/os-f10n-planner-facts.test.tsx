import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {assemble} from '../../../supabase/functions/_shared/adaptive/facts';
import {assembleAtlas} from '../../../supabase/functions/_shared/adaptive/atlas';
import {rowsFor} from '../adaptive/rows';
import {TodaySchedulerView,Feasibility} from '../../../src/features/adaptive/Views';
import {ScheduleWarnings,StatsFitDetails} from '../../../src/features/adaptive/panels/StatsValues';
import {StudyModelDetailsContent} from '../../../src/features/adaptive/panels/LearningDetails';
import {publishAuth} from '../../../src/data/authBoundary';
const mock=vi.hoisted(()=>({update:vi.fn(),settings:{} as any,atlas:{} as any,scheduler:{} as any,look:false}));
vi.mock('../../../src/data',()=>({getApi:()=>({updateProject:mock.update})}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>mock.settings}));
vi.mock('../../../src/features/adaptive/useAdaptive',()=>({useAdaptive:()=>mock.scheduler}));
vi.mock('../../../src/data/adaptive/atlas-api',()=>({useAtlasModel:()=>mock.atlas,useRefreshAtlas:()=>vi.fn()}));
vi.mock('../../../src/data/adaptive/agenda-api',()=>({useAgenda:()=>({enabled:false})}));
vi.mock('../../../src/flags',()=>({isFlagOn:(flag:string)=>flag==='atlasV3'||flag==='v12Look'&&mock.look}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/features/adaptive/PracticeQuestion',()=>({PracticeQuestion:()=>null}));
vi.mock('../../../src/features/adaptive/WeekdayCapacity',()=>({WeekdayCapacity:()=>null}));
let host:HTMLDivElement,root:Root,client:QueryClient;
const now=new Date('2026-11-21T06:00:00Z');
// The Owner lets a last study day extend past the deadline, so the path ends after the 22nd.
const after=new Date('2026-11-23T06:00:00Z');
const id='proj-fixture';
const fixture=(target='2026-11-20')=>rowsFor([{slug:'fixture',cps:2,done:0,target,lastStudy:'2026-11-22'}],{flags:{time_block:true},capacity:{weekday_minutes:65}});
function view(target?:string,at=now){const rows=fixture(target);return {rows,state:assemble(rows,at),rechecks:[]};}
function mount(node:ReactNode){act(()=>root.render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>));}
function button(label:string){const b=[...host.querySelectorAll('button')].find(b=>b.textContent===label);expect(b).toBeTruthy();return b!;}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});vi.useFakeTimers();vi.setSystemTime(now);
 host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 mock.update.mockReset();mock.update.mockResolvedValue({});mock.settings={data:{flags:{time_block:true}}};mock.atlas={};mock.scheduler={};mock.look=false;
});
afterEach(()=>{act(()=>root.unmount());client.clear();host.remove();vi.useRealTimers();});
describe('OS-F10N planner diagnostics',()=>{
 for(const look of [false,true])it('shows real dates and no past shortfall, explains zero available, look '+look,()=>{
  mock.look=look;vi.setSystemTime(after);const data=view(undefined,after);
  const staleFit={pAll:.1,pCore:.2,required:1600,supply:0};
  Object.assign(data.state.projects[id],{feasibility:{slack:-1600},atRisk:true});
  mount(<><TodaySchedulerView data={data as any} pathFits={{[id]:{title:'fixture',fit:staleFit}}}/><Feasibility data={data as any} projectId={id}/></>);
  expect(host.textContent).toContain('Deadline passed (was 20 Nov)');
  expect(host.textContent).toContain('Last study day 22 Nov is after the deadline 20 Nov');
  expect(host.textContent).toContain('Study days left (incl. today)0');
  expect(host.textContent).toContain('0 min available: every path is past its last study day or deadline');
  expect(host.textContent).not.toContain('short by');expect(host.textContent).not.toContain('core at risk');expect(host.textContent).not.toContain('Plan fits');
  act(()=>button('Set new deadline').click());expect(host.querySelector('input[type=date]')).not.toBeNull();expect(button('Save date')).toBeTruthy();
 });
 it('fixes the later last study day without changing the deadline',async()=>{
  const rows=fixture('2026-11-21'),p=assemble(rows,now).projects[id];
  mount(<ScheduleWarnings projectId={id} time={p.time} today="2026-11-21" zone="Asia/Kolkata"/>);
  act(()=>button('Fix last study day').click());
  expect(host.querySelector('input')?.value).toBe('2026-11-21');
  await act(async()=>{host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
  expect(mock.update).toHaveBeenCalledWith(id,{lastStudyOn:'2026-11-21'});
 });
 it('sets a new deadline and matching last study day only on explicit save; archive asks for confirmation',async()=>{
  const p=view().state.projects[id];
  mount(<ScheduleWarnings projectId={id} time={p.time} today="2026-11-21" zone="Asia/Kolkata"/>);
  act(()=>button('Set new deadline').click());expect(mock.update).not.toHaveBeenCalled();
  await act(async()=>{host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
  expect(mock.update).toHaveBeenCalledWith(id,{deadlineAt:'2026-11-21T18:29:00.000Z',lastStudyOn:'2026-11-21',timeConfirmed:true});
  act(()=>button('Archive path').click());expect(mock.update).toHaveBeenCalledTimes(1);
  await act(async()=>{host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
  expect(mock.update).toHaveBeenLastCalledWith(id,{status:'archived'});
 });
 it('does not submit a stale date editor after the account changes',async()=>{
  publishAuth({id:'fixture-owner-a'});
  const p=view().state.projects[id],node=<ScheduleWarnings projectId={id} time={p.time} today="2026-11-21" zone="Asia/Kolkata"/>;
  mount(node);act(()=>button('Set new deadline').click());
  publishAuth({id:'fixture-owner-b'});mount(<ScheduleWarnings projectId={id} time={p.time} today="2026-11-21" zone="Asia/Kolkata"/>);
  await act(async()=>{host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
  expect(mock.update).not.toHaveBeenCalled();expect(host.textContent).toContain('The account or path changed');
 });
 it('labels the model estimate and missing checkpoint estimates',()=>{
  const rows=fixture('2026-11-30');rows.checkpoints.forEach(c=>{c.estimate_minutes=null;});
  const fit=assembleAtlas(rows,now).fits[id];mount(<StatsFitDetails {...fit}/>);
  expect(host.textContent).toContain('estimated required');expect(host.textContent).toContain('2 checkpoints use the default 60 min starting estimate');
  expect(host.textContent).toContain('No measured checkpoint durations yet');
 });
 it('waits for both scheduler and fit inputs and distinguishes error from an empty path list',()=>{
  const data=view();mock.scheduler={data};mount(<StudyModelDetailsContent/>);
  expect(host.querySelector('[aria-label="Loading schedule details"]')).not.toBeNull();
  expect(host.textContent).not.toContain('Deadline passed');
  mock.atlas={error:new Error('offline'),refetch:vi.fn()};mount(<StudyModelDetailsContent/>);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Schedule details unavailable');
  mock.atlas={data:assembleAtlas(data.rows,now)};mount(<StudyModelDetailsContent/>);
  expect(host.textContent).toContain('Deadline passed');expect(host.querySelector('[aria-label="Loading schedule details"]')).toBeNull();
  mock.atlas={...mock.atlas,isFetching:true};mount(<StudyModelDetailsContent/>);
  expect(host.textContent).toContain('Deadline passed');expect(host.querySelector('[aria-label="Loading schedule details"]')).toBeNull();
  mock.settings={data:{flags:{}}};mock.atlas={data:assembleAtlas(rowsFor([]),now)};mount(<StudyModelDetailsContent/>);
  expect(host.textContent).toContain('No paths to schedule.');expect(host.querySelector('[aria-label="Loading schedule details"]')).toBeNull();expect(host.querySelector('[role=alert]')).toBeNull();
 });
});
