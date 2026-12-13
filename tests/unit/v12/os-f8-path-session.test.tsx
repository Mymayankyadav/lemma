import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {setSurfaceBeta} from '../../../src/app/surfaceBetaPreference';
import SessionV7 from '../../../src/features/session/v7/SessionV7';
import V7Path from '../../../src/features/project/v7/V7Path';
import {V12GoalEntry} from '../../../src/features/goals/GoalEntry';
import {SnackbarProvider} from '../../../src/ui/v8';

// OS-F8 VP13: the session bar names Sessions; the path's Plan tab and the session summary offer the goal entries the
// frames draw (Track this course, Log focus time), which open the Goals & habits preview (Q5, Q16).
let previousUrl:string,host:HTMLDivElement,root:Root,client:QueryClient;

beforeEach(()=>{
 previousUrl=window.location.href;
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 host=document.createElement('div');
 document.body.append(host);
 root=createRoot(host);
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 setSurfaceBeta(true);
});

afterEach(async()=>{
 await act(async()=>root.unmount());
 client.clear();
 host.remove();
 setSurfaceBeta(false);
 window.history.replaceState(null,'',previousUrl);
 vi.unstubAllGlobals();
});

async function show(flags:string,path:string,pattern:string,element:React.ReactNode) {
 window.history.replaceState(null,'',`?demo=1&flags=${flags}`);
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><SnackbarProvider>
  <Routes><Route path={pattern} element={element}/></Routes>
 </SnackbarProvider></MemoryRouter></QueryClientProvider>));
}

async function settle(assert:()=>void) {
 let failure:unknown;
 for (let attempt=0;attempt<60;attempt++) {
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  try {assert();return;}
  catch (error) {failure=error;}
 }
 throw failure;
}

describe('path and session under v12 (frames path, session)',()=>{
 it('the goal entry opens the Goals & habits preview and says it is coming',async()=>{
  await show('v8Look,v12Look','/','/',<V12GoalEntry label="Track this course"/>);
  const link=host.querySelector('.v12-goal-entry a')!;
  expect(link.textContent).toBe('Track this course');
  expect(link.getAttribute('href')).toBe('/goals');
  expect(host.querySelector('.v12-goal-entry-status')?.textContent).toBe('Coming soon');
 });

 it('the session bar names Sessions, and the summary offers Log focus time',async()=>{
  await show('v7Shell,v8Look,v12Look','/s/real-analysis/7','/s/:slug/:n',<SessionV7/>);
  await settle(()=>expect(host.querySelector('header.v12-appbar .v12-title')?.textContent).toBe('Session 7'));
  const bar=host.querySelector('header.v12-appbar')!;
  expect(bar.getAttribute('data-tier')).toBe('detail');
  expect(bar.querySelector('.v12-sub')?.textContent).toBe('Sessions');
  expect(bar.querySelector('button[aria-label="Back to Sessions"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Summary"] .v12-goal-entry a')?.textContent).toBe('Log focus time');
 });

 it('the path’s Plan tab offers Track this course',async()=>{
  await show('v7Shell,v8Look,v12Look','/p/real-analysis','/p/:slug',<V7Path/>);
  await settle(()=>expect(host.querySelector('.v12-goal-entry a')?.textContent).toBe('Track this course'));
 });

 it('without v12 neither page shows a goal entry',async()=>{
  await show('v7Shell,v8Look,-v12Look','/s/real-analysis/7','/s/:slug/:n',<SessionV7/>);
  await settle(()=>expect(host.querySelector('[aria-label="Summary"]')).not.toBeNull());
  expect(host.querySelector('.v12-goal-entry')).toBeNull();
  expect(host.querySelector('header.v12-appbar')).toBeNull();
 });
});
