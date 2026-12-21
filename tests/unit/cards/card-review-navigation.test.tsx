import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {createMemoryRouter,RouterProvider} from 'react-router';
import {demoResume} from '../../../src/features/review-run/v6/demo';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {QueryClientProvider,QueryClient,useQuery} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CardV7 from '../../../src/features/card/v7/CardV7';
import type {CardDetail} from '../../../src/data/types';

const f=vi.hoisted(()=>({repair:false,api:null as DemoAdapter|null,settings:null as Awaited<ReturnType<DemoAdapter['getSettings']>>|null,notify:vi.fn()}));
vi.mock('../../../src/data',()=>({getApi:()=>f.api}));
vi.mock('../../../src/data/hooks',async load=>{
 const original=await load<typeof import('../../../src/data/hooks')>();
 return {...original,useCard:(no:number)=>useQuery({queryKey:['card',no],queryFn:()=>f.api!.getCard(no)}),
  useProjects:()=>({data:[]}),useSettings:()=>({data:f.settings}),useProject:()=>({data:{checkpoints:[]}}),
  useSetNoteStatus:()=>({}),useUpdateNote:()=>({}),useDismissComment:()=>({})};
});
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>f.repair}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>f.notify}));
vi.mock('../../../src/app/v7/useMinWidth',()=>({useMinWidth:()=>false}));
vi.mock('../../../src/app/v7/V7Shell',()=>({DetailHeader:()=>null}));
vi.mock('../../../src/app/v7/Margin',()=>({Margin:()=>null}));
vi.mock('../../../src/flags',()=>({isFlagOn:()=>false}));
vi.mock('../../../src/ui/MathText',()=>({MathText:()=>null}));
vi.mock('../../../src/ui/v7/ActionSheet',()=>({ActionSheet:()=>null}));
vi.mock('../../../src/ui/v7/Dock',()=>({Dock:({children}:{children:ReactNode})=><div>{children}</div>}));
vi.mock('../../../src/ui/v7/components',()=>({
 Sheet:({open,children,footer,onClose}:any)=>open?<section><button onClick={onClose}>Close editor</button>{children}{footer}</section>:null,
 Button:({children,onClick,disabled}:any)=><button onClick={onClick} disabled={disabled}>{children}</button>,
 Picker:()=>null,IconButton:()=>null,Skeleton:()=>null,StatTile:()=>null,
}));

let host:HTMLDivElement,root:Root,queries:QueryClient,router:ReturnType<typeof createMemoryRouter>;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();sessionStorage.setItem('lemma.demo','1');
 f.api=new DemoAdapter({timeZone:'UTC'}); queries=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const start=demoSeedFixture.notes[0].note.noteNo;
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
 router=createMemoryRouter([{path:'/cards/:no',element:<CardV7/>},{path:'/paths',element:<h1>Paths</h1>},{path:'/review/run',element:<h1>Review</h1>}],{initialEntries:['/cards/'+start]});
});
afterEach(()=>{act(()=>root.unmount());router.dispose();host.remove();queries.clear();vi.restoreAllMocks();vi.useRealTimers();vi.unstubAllGlobals();});
const first=demoSeedFixture.notes[0].note.noteNo,second=demoSeedFixture.notes[1].note.noteNo;
const input=()=>host.querySelector<HTMLTextAreaElement>('textarea[placeholder="What is unclear or wrong on this card?"]')!;
const button=(text:string)=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent===text);
const type=async(value:string)=>{await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input(),value);input().dispatchEvent(new Event('input',{bubbles:true}));});expect(input().value).toBe(value);};
async function mount(){
 f.settings=await f.api!.getSettings();
 // Prewarm both detail query keys as the desktop split view does between cached selections.
 for(const no of [first,second])queries.setQueryData(['card',no],await f.api!.getCard(no));
 await act(async()=>root.render(<QueryClientProvider client={queries}><RouterProvider router={router}/></QueryClientProvider>));
 await vi.waitFor(()=>expect(input()).toBeTruthy(),{timeout:5000});
}

it.each([false,true].flatMap(repair=>['stay','leave','return to same card'].map(mode=>({repair,mode}))))('exact card start on $mode, study layout $repair',async({repair,mode})=>{
 f.repair=repair;await mount();expect(button('Review now')).toBeTruthy();
 let release!:()=>void;
 const hold=async<T,>(answer:T)=>{await new Promise<void>(resolve=>{release=resolve});return answer;};
 const target=f.api!.getReviewTargetItems.bind(f.api!),exact=f.api!.getExactReviewCard.bind(f.api!);
 const wait=repair?vi.spyOn(f.api!,'getReviewTargetItems').mockImplementation(async(...args)=>hold(await target(...args))):
  vi.spyOn(f.api!,'getExactReviewCard').mockImplementation(async(...args)=>hold(await exact(...args)));
 await act(async()=>button('Review now')!.click());
 expect(wait).toHaveBeenCalledOnce();
 if(mode!=='stay'){await act(async()=>{await router.navigate('/paths');});expect(host.textContent).toContain('Paths');}
 if(mode==='return to same card')await act(async()=>{await router.navigate('/cards/'+first);});
 await act(async()=>release());const durable=demoResume();
 expect(durable?.items[0].cardId).toBe((await f.api!.getCard(first)).cards[0].cardId);
 console.log('delayed exact card review',repair,{first,visible:host.textContent,url:router.state.location.pathname+router.state.location.search});
 expect(router.state.location.pathname).toBe(mode==='stay'?'/review/run':mode==='leave'?'/paths':'/cards/'+first);
});
