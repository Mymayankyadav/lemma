import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router';
import {expect,it,vi} from 'vitest';
import {createDemoProposalDraftApi,DEMO_DRAFT_SOURCE} from '../../../src/data/proposal-drafts/demo';
import PlanProposalV7 from '../../../src/features/plan-proposal/v7/PlanProposalV7';

const proposal={id:DEMO_DRAFT_SOURCE.proposalId,kind:'plan_change',projectSlug:'proofs',sessionNumber:null};
const project={project:{title:'Proofs'},subject:{name:'Math'},checkpoints:[
 {id:'c1',code:'CP1',title:'Induction',position:1,ui:'now',stage:'Foundations'},
]};
let api:ReturnType<typeof createDemoProposalDraftApi>;
vi.mock('../../../src/data/proposal-drafts',()=>({getProposalDraftApi:()=>api}));
vi.mock('../../../src/data/hooks',()=>({
 useProposal:()=>({data:proposal}),useProject:()=>({data:project}),useProjects:()=>({data:[]}),
 useApproveProposal:()=>({}),useRejectProposal:()=>({}),
}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/app/v7/readingIntent',()=>({useReadingIntent:()=>()=>({})}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({DetailHeader:()=>null}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));

it('keeps an unfinished checkpoint rename when draft creation succeeds and saves it on the new version',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 sessionStorage.clear();
 api=createDemoProposalDraftApi();
 const create=api.createDraft.bind(api);
 let release!:()=>void;
 const wait=new Promise<void>(resolve=>{release=resolve;});
 vi.spyOn(api,'createDraft').mockImplementationOnce(async input=>{
  const receipt=await create(input);
  await wait;
  return receipt;
 });
 const host=document.createElement('div');
 document.body.append(host);
 const root=createRoot(host);
 async function click(label:string){
  const button=[...host.querySelectorAll('button')].find(item=>item.textContent?.trim()===label);
  expect(button,label).toBeDefined();
  await act(async()=>button!.click());
 }
 const title=()=>host.querySelector<HTMLInputElement>('input[maxlength="80"]');
 async function rename(value:string){
  await act(async()=>{
   const input=title()!;
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);
   input.dispatchEvent(new Event('input',{bubbles:true}));
  });
 }
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/proposals/'+proposal.id]}>
   <Routes><Route path="/proposals/:id" element={<PlanProposalV7/>}/></Routes>
  </MemoryRouter>));
  await click('Start an edit');
  await rename('First rename');
  await click('Add change to draft');
  await click('Save edit');
  const [created]=(await api.listDrafts()).items;
  expect(created.payload.ops).toEqual([{op:'update',code:'CP1',title:'First rename'}]);
  await rename('Second rename');
  await act(async()=>release());
  expect(title()?.value).toBe('Second rename');
  await click('Add change to draft');
  await click('Save edit');
  const [saved]=(await api.listDrafts()).items;
  expect(saved.id).toBe(created.id);
  expect(saved.draftVersion).toBe(created.draftVersion+1);
  expect(saved.payload.ops).toEqual([
   {op:'update',code:'CP1',title:'First rename'},{op:'update',code:'CP1',title:'Second rename'},
  ]);
  expect(title()).toBeNull();
 }finally{
  await act(async()=>root.unmount());
  host.remove();sessionStorage.clear();vi.unstubAllGlobals();
 }
});
