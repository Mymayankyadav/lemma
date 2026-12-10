import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {createMemoryRouter,RouterProvider} from 'react-router';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {QueryClientProvider,QueryClient,useQuery} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import CardV7 from '../../../src/features/card/v7/CardV7';
import type {CardDetail} from '../../../src/data/types';

const f=vi.hoisted(()=>({api:null as DemoAdapter|null,settings:null as Awaited<ReturnType<DemoAdapter['getSettings']>>|null,notify:vi.fn()}));
vi.mock('../../../src/data',()=>({getApi:()=>f.api}));
vi.mock('../../../src/data/hooks',async load=>{
 const original=await load<typeof import('../../../src/data/hooks')>();
 return {...original,useCard:(no:number)=>useQuery({queryKey:['card',no],queryFn:()=>f.api!.getCard(no)}),
  useProjects:()=>({data:[]}),useSettings:()=>({data:f.settings}),useProject:()=>({data:{checkpoints:[]}}),
  useSetNoteStatus:()=>({}),useUpdateNote:()=>({}),useDismissComment:()=>({})};
});
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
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
it('acknowledges only the submitted card after a pending save and navigation',async()=>{
 const firstText='Question belonging to the first card',secondText='A separate question on the second card';
 await mount();await type(firstText);
 const add=f.api!.addComment.bind(f.api);let release!:()=>void;
 const pending=vi.spyOn(f.api!,'addComment').mockImplementation(async(...args)=>{
  const receipt=await add(...args);await new Promise<void>(done=>{release=done});return receipt;
 });
 await act(async()=>button('Save note')!.click());
 expect(pending).toHaveBeenCalledOnce();
 await act(async()=>{await router.navigate('/cards/'+second);});
 expect(input().value).toBe('');await type(secondText);
 await act(async()=>release());
 expect(input().value).toBe(secondText);
 expect((await f.api!.getCard(first)).comments.filter(c=>c.body===firstText)).toHaveLength(1);
 expect((await f.api!.getCard(second)).comments.filter(c=>c.body===firstText)).toHaveLength(0);
 await act(async()=>{await router.navigate('/cards/'+first);});
 expect(input().value).toBe('');
 await act(async()=>{await router.navigate('/cards/'+second);});
 expect(input().value).toBe(secondText);
 pending.mockRestore();await act(async()=>button('Save note')!.click());
 expect((await f.api!.getCard(second)).comments.filter(c=>c.body===secondText)).toHaveLength(1);
});

it('retains a new edit even when its text becomes identical to the pending submission',async()=>{
 const text='Please explain the boundary case';await mount();await type(text);
 const add=f.api!.addComment.bind(f.api);let release!:()=>void;
 vi.spyOn(f.api!,'addComment').mockImplementation(async(...args)=>{
  const receipt=await add(...args);await new Promise<void>(done=>{release=done});return receipt;
 });
 await act(async()=>button('Save note')!.click());
 await type('A replacement question');await type(text);
 await act(async()=>release());
 expect(input().value).toBe(text);
 expect((await f.api!.getCard(first)).comments.filter(c=>c.body===text)).toHaveLength(1);
});
