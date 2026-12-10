import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {Link,MemoryRouter,Route,Routes} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {Proposal} from '../../../src/data/types';
import type {ProposalDraftRecord,ProposalDraftApi} from '../../../src/data/proposal-drafts/contract';
import {ProposalDraftError} from '../../../src/data/proposal-drafts/contract';
import PlanProposalV6 from '../../../src/features/plan-proposal/v6/PlanProposalV6';

const mocks=vi.hoisted(()=>({
 proposal:vi.fn(),project:vi.fn(),approve:vi.fn(),reject:vi.fn(),draftApi:vi.fn(),
}));
vi.mock('../../../src/data/hooks',()=>({
 useProposal:mocks.proposal,useProject:mocks.project,
 useApproveProposal:mocks.approve,useRejectProposal:mocks.reject,
}));
vi.mock('../../../src/data/proposal-drafts',()=>({getProposalDraftApi:mocks.draftApi}));
const proposal:Proposal={
 id:'11111111-1111-4111-8111-111111111111',kind:'plan_change',projectSlug:'proofs',
 projectGlyph:'sum',sessionNumber:null,origin:'chatgpt',reason:'Clarify the exercise',
 createdAt:'2026-11-08T00:00:00Z',card:null,cardEdit:null,plan:null,
 planChange:{ops:[{op:'add',code:'CP2',title:'New step',objective:'Learn',
  criterion:'Explain',steps:['Check'],source:'Book',pages:'18'}]},
};
const existing:ProposalDraftRecord={
 id:'22222222-2222-4222-8222-222222222222',proposalId:proposal.id,
 targetId:'33333333-3333-4333-8333-333333333333',
 status:'saved',draftVersion:3,baseVersions:{proposal:7,target:12},
 payload:{ops:[{op:'update',code:'CP1',title:'Older draft'}]},
 createdAt:'2026-11-08T00:00:00Z',editedAt:'2026-11-08T01:00:00Z',
};
let host:HTMLDivElement,root:Root,adapter:ProposalDraftApi;
let saved:ReturnType<typeof vi.fn>,submitted:ReturnType<typeof vi.fn>;
async function render(){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/proposals/'+proposal.id]}>
  <Routes><Route path="/proposals/:id" element={<PlanProposalV6/>}/></Routes>
 </MemoryRouter>));
}
async function click(name:string){
 const b=[...host.querySelectorAll('button')].find(b=>b.textContent?.trim()===name);
 expect(b,'Missing button: '+name).toBeDefined();
 await act(async()=>b!.click());
}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 mocks.proposal.mockReturnValue({data:proposal,isPending:false,isError:false,refetch:vi.fn()});
 mocks.project.mockReturnValue({data:{checkpoints:[{
  id:'c1',code:'CP1',title:'Original step',ui:'now',position:1,stage:'Foundations',
  currentStep:0,stepsTotal:1,recheckDue:null,dueCards:0,
 }]},isPending:false,isError:false,refetch:vi.fn()});
 mocks.approve.mockReturnValue({isPending:false,mutateAsync:vi.fn(async()=>({}))});
 mocks.reject.mockReturnValue({isPending:false,mutateAsync:vi.fn(async()=>({}))});
 saved=vi.fn(async(_,version:number,payload:Record<string,unknown>)=>({
  record:{...existing,payload,draftVersion:version+1},actionNo:31,
 }));
 submitted=vi.fn(async(_,version:number)=>({
  record:{...existing,status:'submitted',draftVersion:version+1},actionNo:32,
 }));
 adapter={mode:'demo',listDrafts:vi.fn(async()=>({items:[existing],total:1,nextCursor:null})),
  getDraft:vi.fn(async()=>existing),getSource:vi.fn(async()=>({
   proposalId:proposal.id,targetId:existing.targetId,
   baseVersions:{proposal:7,target:12}})),createDraft:vi.fn(),saveDraft:saved,submitDraft:submitted,
  discardDraft:vi.fn()};
 mocks.draftApi.mockReturnValue(adapter);
});
afterEach(async()=>{
 await act(async()=>root.unmount());
 host.remove();vi.clearAllMocks();
});

it('keeps accepted input typed after saving starts',async()=>{
 let finish!:(value:any)=>void;
 vi.mocked(adapter.saveDraft).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 await render(); await click('Edit draft');
 const field=host.querySelector<HTMLTextAreaElement>('[aria-label="Full draft payload"]')!;
 const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!;
 async function type(text:string){
  await act(async()=>{set.call(field,text);field.dispatchEvent(new Event('input',{bubbles:true}));});
 }
 const first={ops:[{op:'update',code:'CP1',title:'First edit'}]};
 const latest={ops:[{op:'update',code:'CP1',title:'Later edit'}]};
 await type(JSON.stringify(first)); await click('Save draft');
 expect(field.disabled).toBe(false);
 await type(JSON.stringify(latest));
 expect(field.value).toContain('Later edit');
 await act(async()=>finish({record:{...existing,draftVersion:4,payload:first},actionNo:1}));
 const remaining=host.querySelector<HTMLTextAreaElement>('[aria-label="Full draft payload"]');
 expect(remaining?.value).toContain('Later edit');
 vi.mocked(adapter.saveDraft).mockResolvedValue({record:{...existing,draftVersion:5,payload:latest},actionNo:2} as any);
 await click('Save draft');
 expect(adapter.saveDraft).toHaveBeenLastCalledWith(existing.id,4,latest);
 expect(host.querySelector('[aria-label="Full draft payload"]')).toBeNull();
});
