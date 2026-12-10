import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {describe,expect,it,vi,beforeEach} from 'vitest'
import {estimateFinish} from '../../../src/ui/timeline/progress'
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter'
import type {DemoStore} from '../../../src/data/demo/model'

// Keep the real useHome/useProject hooks and the real demo adapter. The only
// substitution is the adapter instance, so Today selects its own goal path.
let adapter:DemoAdapter
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused.js'}));
vi.mock('../../../src/data',()=>({getApi:()=>adapter}))
vi.mock('../../../src/features/home/ReviewOutlook',()=>({
 ReviewOutlook:()=>null,
}))

import Page from '../../../src/features/home/Page'

// N102: v6Shell defaults on; this suite covers the legacy (flag-off) screen.
beforeEach(()=>{window.history.replaceState(null,'','/?flags=-v6Shell');});

const sizes=[14,15,40] as const

function boundaryFixture():DemoStore{
 const fixture=structuredClone(demoSeedFixture)
 // Build checkpoints, not ProjectSummary stubs: DemoAdapter must derive the
 // true done, total and next-checkpoint values for the Today query.
 fixture.checkpoints=fixture.projects.flatMap((project,index)=>{
  const source=demoSeedFixture.checkpoints.find(cp=>cp.projectId===project.id)
   ??demoSeedFixture.checkpoints[0]
  return Array.from({length:sizes[index]},(_,position)=>({
   ...source,
   id:project.id+'-boundary-'+(position+1),
   projectId:project.id,
   code:'CP'+(position+1),
   title:position===3?'Next proof checkpoint':'Proof checkpoint '+(position+1),
   position:(position+1)*10,
   status:position<3?'demonstrated' as const:position===3?'in_progress' as const:'not_started' as const,
   currentStep:position===3?2:0,
   steps:['Set up the proof','Show the key step','Check the argument'],
   prereqs:position===0?[]:['CP'+position],
   conceptIds:[],
   dueOn:null,
   demonstratedAt:null,
   recheckDue:null,
   needsRevisit:false,
   proposed:false,
  }))
 })
 return fixture
}

describe('completed checkpoint forecast',()=>{
 it.each([false,true])('keeps a completed goal finished today with later target=%s',async future=>{
  window.history.replaceState(null,'','/?demo=1&flags=-v6Shell');vi.stubGlobal('fetch',()=>{throw Error('External disabled');});
  const now=Date.parse('2026-12-10T12:00:00Z');vi.useFakeTimers({toFake:['Date'],now});
  const fixture=boundaryFixture();fixture.checkpointEvents=[];
  for(const project of fixture.projects)project.targetDate=future?'2027-06-30':null;
  for(const cp of fixture.checkpoints){cp.status='demonstrated';cp.demonstratedAt='2026-12-10T10:00:00Z';}
  adapter=new DemoAdapter({fixture,now:()=>now,timeZone:'UTC'});const home=await adapter.getHome();
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:60_000}}});
  client.setQueryData(['home'],home);client.setQueryData(['settings'],await adapter.getSettings());
  for(const project of home.projects)client.setQueryData(['project',project.slug],await adapter.getProject(project.slug));
  vi.stubGlobal('ResizeObserver',class{observe(){} unobserve(){} disconnect(){}});
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
  try{
   await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><Page/></MemoryRouter></QueryClientProvider>));
   await vi.waitFor(()=>expect(host.querySelectorAll('[data-goal-card]')).toHaveLength(3),{timeout:15_000});
   const results=Array.from(host.querySelectorAll('[data-goal-card]')).map(card=>({distance:card.querySelector('[data-goal-distance]')?.textContent,foot:card.querySelector('[data-goal-footnote]')?.textContent,finish:card.querySelector('[data-goal-footnote] span')?.textContent}));
   console.log('actual complete Today cards',future,results);
   expect(home.projects.filter(p=>!p.system).every(p=>p.done===p.total&&p.total>0)).toBe(true);
   for(const r of results)expect(r.finish).toBe('Dec 10');
  }finally{await act(async()=>root.unmount());client.clear();host.remove();vi.useRealTimers();vi.unstubAllGlobals();window.history.replaceState(null,'','/?flags=-v6Shell');}
 },30_000);
});

it.each([0,3])('retains a future target projection for a plan with %i approved checkpoints and none completed',total=>{
 const now=Date.parse('2026-12-10T12:00:00Z');
 const projected=estimateFinish({projectId:'synthetic',done:0,total,targetDate:'2027-06-30',now});
 expect(projected.finish?.toISOString().slice(0,10)).toBe('2027-06-30');
});
