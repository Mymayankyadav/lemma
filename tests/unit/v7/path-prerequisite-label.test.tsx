import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {checkpointRow} from '../../../src/data/live/helpers';
import {nodeText} from '../../../src/features/project/v7/pathModel';
import V7Path from '../../../src/features/project/v7/V7Path';
import type {ProjectDetail,Settings} from '../../../src/data/types';
const f=vi.hoisted(()=>({detail:null as ProjectDetail|null,settings:null as Settings|null,api:null as DemoAdapter|null}));
vi.mock('../../../src/data',()=>({getApi:()=>f.api}));
vi.mock('../../../src/data/hooks',async load=>({...await load<typeof import('../../../src/data/hooks')>(),
 useProject:()=>({data:f.detail}),useHome:()=>({data:{projects:[],next:null,exam:null}}),
 useSettings:()=>({data:f.settings}),useCheckpoint:()=>({data:undefined}),
}));
vi.mock('../../../src/features/exam/usePathExam',()=>({usePathExam:()=>({sittings:[],sitting:null})}));
vi.mock('../../../src/features/adaptive/panels/PathEstimates',()=>({usePathEstimates:()=>({minutes:()=>0,byCode:new Map()}),hoursEstimate:()=>''}));
vi.mock('../../../src/features/exam/IdeasList',()=>({IdeasList:()=>null}));
vi.mock('../../../src/data/exam/queries',()=>({useExamIdeas:()=>({data:[]})}));
vi.mock('../../../src/flags',()=>({isFlagOn:()=>false}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused.js'}));
let client:QueryClient,root:ReturnType<typeof createRoot>,host:HTMLElement;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',()=>{throw Error('External access disabled');});sessionStorage.clear();
 client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();client.clear();vi.unstubAllGlobals();});
it.each(['adjacent','branch'])('the path names a real incomplete prerequisite for a %s dependency',async mode=>{
 const fixture=structuredClone(demoSeedFixture),project=fixture.projects[0],first=fixture.checkpoints.filter(cp=>cp.projectId===project.id).sort((a,b)=>a.position-b.position).slice(0,3);
 const [a,b,c]=first;
 [a.title,b.title,c.title]=['Prove the base lemma','Explore unrelated examples','Apply the lemma'];
 for(const cp of first){
  cp.prereqs=[];cp.status='not_started';cp.proposed=false;cp.needsRevisit=false;cp.demonstratedAt=null;cp.recheckDue=null;cp.stage='Branching argument';
 }
 a.status='in_progress';c.prereqs=[mode==='adjacent'?b.code:a.code];
 f.api=new DemoAdapter({fixture,timeZone:'UTC'});f.settings=await f.api.getSettings();f.detail=await f.api.getProject(project.slug);
 const stored=await f.api.getCheckpoint(project.slug,c.code),expected=mode==='adjacent'?b:a;
 expect(stored.prereqs).toEqual([expected.code]);expect(stored.view.ui).toBe('locked');
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter><V7Path selectedSlug={project.slug}/></MemoryRouter></QueryClientProvider>));
 const row=host.querySelector('[data-checkpoint-code="'+c.code+'"]');expect(row,host.textContent).toBeTruthy();
 console.log(mode,'real prerequisite',expected.code,expected.title,'visible row',row!.textContent,'computed text',nodeText(f.detail.checkpoints,f.detail.checkpoints.findIndex(cp=>cp.code===c.code)).detail);
 expect(row!.textContent).toContain('After '+expected.title);
},20_000);

it('uses every declared unfinished parent while safely displaying older saved summaries',()=>{
 const parent=(id:string,code:string,title:string,ui:'now'|'done'|'next')=>({id,code,title,ui,position:1,currentStep:0,stepsTotal:1,recheckDue:null,dueCards:0});
 const a=parent('a','A','Base proof','now'),b=parent('b','B','Demonstrated step','done'),c=parent('c','C','Independent exercise','next'),e=parent('e','E','Second proof','next');
 const target=checkpointRow({id:'d',code:'D',title:'Apply both proofs',position:5,status:'not_started',current_step:0,steps:[]},[a,b,e],'2026-12-09');
 expect(nodeText([a,b,c,target,e],3).detail).toBe('After Base proof, Second proof');
 const {prereqs,...older}=target;
 expect(nodeText([a,b,c,older,e],3).detail).toBe('Locked');
});
