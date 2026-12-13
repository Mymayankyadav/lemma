import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,useLocation} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import ReviewHubV7 from '../../../src/features/review/v7/ReviewHubV7';

const fixture=vi.hoisted(()=>({
 start:vi.fn(),homeAvailable:true,refetch:vi.fn(async()=>({})),homeDue:12,
 nodes:[] as unknown[],cards:[] as unknown[],
}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({
 useDeckTree:()=>({data:fixture.nodes,isSuccess:true,refetch:fixture.refetch}),useReviewItems:()=>({data:fixture.cards,refetch:fixture.refetch}),
 useSettings:()=>({data:{reviewsPerDay:100,timeZone:'UTC'},isSuccess:true,refetch:fixture.refetch}),
 useHome:()=>({data:{projects:[],due:fixture.homeDue},refetch:fixture.refetch}),
 useInsightData:()=>({data:{reviews:[]}}),
}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:undefined,isFetching:false,isError:false})}));
vi.mock('../../../src/features/review/v7/useStartRound',()=>({useStartRound:()=>({start:fixture.start,busy:false,issue:null})}));
vi.mock('../../../src/features/review-run/v6/adapter',()=>({resumeRun:async()=>null}));
vi.mock('../../../src/features/review/v6/estimate',()=>({useReviewEstimate:()=>1}));
vi.mock('../../../src/ui/v7/savedCopy',()=>({useSavedCopyAt:()=>null}));
vi.mock('../../../src/ui/v7/useAnimatedNumber',()=>({useAnimatedNumber:(value:number)=>value}));
vi.mock('../../../src/features/cards/v7/FirstCardPanel',()=>({default:()=>null}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:({children}:{children:ReactNode})=><header>{children}</header>}));
vi.mock('../../../src/ui/v7/Controls',()=>({
 Button:({children,onClick,disabled,'aria-label':label}:{children:ReactNode;onClick:()=>void;disabled?:boolean;'aria-label'?:string})=><button aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>,
 Switch:({label,checked,onChange}:{label:string;checked:boolean;onChange:(value:boolean)=>void})=><label><input type="checkbox" aria-label={label} checked={checked} onChange={event=>onChange(event.target.checked)}/>{label}</label>,
}));
vi.mock('../../../src/ui/v7/Sheet',()=>({
 Sheet:({open,children,footer}:{open:boolean;children:ReactNode;footer:ReactNode})=>open?<section aria-label="Customise this round">{children}{footer}</section>:null,
}));


let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});fixture.refetch.mockClear();fixture.homeDue=12;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
async function render(){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/review']}><ReviewHubV7/></MemoryRouter>));
 await act(async()=>{await Promise.resolve();});
}

// OS-F9 (Owner, release Canary): Review said "No cards yet" while Today offered 20 cards due.
it('does not say there are no cards when Today counts cards due: it reads again, then says so with Retry',async()=>{
 await render();
 expect(fixture.refetch).toHaveBeenCalled();
 expect(host.textContent).not.toContain('No cards yet');
 expect(host.textContent).not.toContain('Nothing due');
 expect(host.querySelector('[role="alert"]')?.textContent).toContain('Today counts 12 cards due');
 const retry=[...host.querySelectorAll('button')].find(button=>button.textContent==='Retry');
 expect(retry).toBeDefined();
 fixture.refetch.mockClear();
 await act(async()=>retry!.click());
 expect(fixture.refetch).toHaveBeenCalled();
});
it('keeps the empty state when Today counts nothing due',async()=>{
 fixture.homeDue=0;
 await render();
 expect(host.querySelector('[role="alert"]')).toBeNull();
 expect(fixture.refetch).not.toHaveBeenCalled();
});

it('holds the single loading state until the OS-F9 re-read settles',async()=>{
 let release!:()=>void;
 const held=new Promise<{}>(resolve=>{release=()=>resolve({});});
 fixture.refetch.mockImplementation(()=>held);
 try{
  await render();
  expect(host.querySelector('main')?.dataset.studyStatus).toBe('loading');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host.textContent).not.toContain('Nothing due');
  await act(async()=>release());
  expect(host.querySelector('main')?.dataset.studyStatus).toBe('error');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Today counts 12 cards due');
 }finally{release();fixture.refetch.mockImplementation(async()=>({}));}
});
