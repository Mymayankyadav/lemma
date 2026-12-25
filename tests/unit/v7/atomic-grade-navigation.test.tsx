import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {Link, MemoryRouter, Route, Routes, useLocation} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import ReviewRoundV7 from '../../../src/features/review-run/v7/ReviewRoundV7';
import type {DurableRun} from '../../../src/features/review-run/v6/transport';

const api = vi.hoisted(() => ({
  owner: '00000000-0000-4000-8000-000000000001',
  a: '00000000-0000-4000-8000-000000000002',
  b: '00000000-0000-4000-8000-000000000003',
  getRun: vi.fn(), resume: vi.fn(), unpause: vi.fn(), skip: vi.fn(), pause: vi.fn(),
  missing: false,
  confirm: vi.fn(),
  saved: vi.fn(),
  queries: {invalidateQueries: vi.fn()},
}));
vi.mock('../../../src/data/StudyUiRelease', () => ({useStudyUi: () => true}));
vi.mock('../../../src/data/authBoundary', () => ({authOwner: () => api.owner, authGeneration: () => 1, onAccountChange: () => () => {}}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/review-run/v6/adapter', () => ({getRun: api.getRun, resumeRun: api.resume, unpauseRun: api.unpause, pauseRun:api.pause, lastGraded: () => null}));
vi.mock('../../../src/features/review-run/v7/scopedRound', async original => ({
  ...await original<typeof import('../../../src/features/review-run/v7/scopedRound')>(), skipChangedStudyItem:api.skip,
}));
vi.mock('../../../src/features/review-run/v7/gradeIntent', () => ({
  savedGrade: api.saved,
  saveGrade: (run: DurableRun, input: {rating:number}) => ({ownerId: api.owner, runId:run.id, itemId:run.items[0].id, rating:input.rating}),
  confirmGrade: api.confirm,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({queryKey}: {queryKey: unknown[]}) => ({data: queryKey[6] && !(api.missing && queryKey[6]==='card-'+api.a) ? {cardId:queryKey[6],type:'basic',kind:'definition',front:'Question '+queryKey[6],back:'Answer'} : null}),
  useQueryClient: () => api.queries,
}));
vi.mock('../../../src/data/hooks', () => ({
  useHome: () => ({data: {projects: []}}), useSettings: () => ({data: {ui:{}}}), useRecordReview: () => ({}),
}));
vi.mock('../../../src/lib/fsrs', () => ({
  scheduleConfig: () => ({}), preview: () => Object.fromEntries([1,2,3,4].map(rating => [rating,{delay:60000,card:{}}])),
}));
function round(id: string, done = false): DurableRun {
  return {
    id, status: done ? 'exhausted' : 'running', position: done ? 1 : 0, version: done ? 2 : 1,
    startedAt: '2026-12-01T10:00:00Z', endedAt: null, scopeLabel: id === api.a ? 'Round A' : 'Round B',
    items: [{id:'item-'+id, cardId:'card-'+id, position:0, expectedCardVersion:1, state:done?'graded':'pending', reviewId:done?1:null}],
    progress: {position:done?1:0, total:1, graded:done?1:0, skipped:0, remaining:done?0:1, done},
  };
}
function Location() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}
let host:HTMLDivElement, root:Root;
beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
  localStorage.clear(); sessionStorage.clear();
  api.getRun.mockImplementation(async (id:string) => round(id));
  api.missing=false;api.saved.mockReturnValue(null);
  host=document.createElement('div'); document.body.append(host); root=createRoot(host);
});
afterEach(() => {act(() => root.unmount());host.remove();vi.clearAllMocks();});
it.each(['fresh grade', 'retried grade', 'skip', 'leave', 'resume'])('a late %s from A preserves the currently open run B', async action => {
  const intent = {ownerId:api.owner, runId:api.a, itemId:'item-'+api.a, rating:3};
  let complete!: () => void;
  const delayed = () => new Promise<DurableRun>(resolve => {complete = () => resolve(round(api.a,action==='skip'));});
  if(action === 'retried grade') {
    api.saved.mockImplementation((_owner:string, id:string) => id===api.a ? intent : null);
    api.confirm.mockRejectedValueOnce(new Error('Transient disconnection'));
  }
  if(action.endsWith('grade')) api.confirm.mockImplementationOnce(() => new Promise(res => {complete = () => res({run:round(api.a,true),applied:true});}));
  if(action==='skip') {api.missing=true;api.skip.mockImplementationOnce(delayed);}
  if(action==='leave') api.pause.mockImplementationOnce(delayed);
  if(action==='resume') {api.resume.mockResolvedValueOnce({...round(api.a),status:'paused'});api.unpause.mockImplementationOnce(delayed);}
  await act(async () => root.render(<MemoryRouter initialEntries={[action==='resume'?'/review/run':'/review/run?run='+api.a]}>
    <Location/><Link to={'/review/run?run='+api.b}>Open B</Link>
    <Routes><Route path="/review/run" element={<ReviewRoundV7/>}/><Route path="/review/done" element={<p>Results</p>}/><Route path="/review" element={<p>Review home</p>}/></Routes>
  </MemoryRouter>));
  const click = async (selector:string) => {
    const node=host.querySelector<HTMLElement>(selector);
    expect(node,selector).toBeTruthy();await act(async () => node!.click());
  };
  if(action === 'fresh grade') {
    await click('.v7-review-dock button');
    await click('button[data-grade="good"]');
  } else if(action==='retried grade') {
    const retry=Array.from(host.querySelectorAll('button')).find(button => button.textContent==='Retry grade confirmation');
    expect(retry).toBeDefined();await act(async () => retry!.click());
  }
  if(action==='leave') await click('button[aria-label="Leave"]');
  if(action==='skip' || action==='resume') {
    const label = action==='skip' ? 'Skip stale card' : 'Resume this round';
    const button=Array.from(host.querySelectorAll('button')).find(button => button.textContent===label);
    expect(button,label).toBeDefined();await act(async () => button!.click());
  }
  if(action.endsWith('grade')) expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({runId:api.a,rating:3}));
  await click('a');
  expect(host.querySelector('h1')?.textContent).toBe('Round B');
  await act(async () => complete());
  expect(host.querySelector('output')?.textContent).toBe('/review/run?run='+api.b);
  expect(host.querySelector('h1')?.textContent).toBe('Round B');
});
