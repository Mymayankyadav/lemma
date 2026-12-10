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
 vi.useFakeTimers({toFake:['Date','setInterval','clearInterval'],now:new Date('2026-12-08T09:00:00Z')});
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();sessionStorage.setItem('lemma.demo','1');
 const seed=structuredClone(demoSeedFixture);seed.notes[0].cards[0].state.due='2026-12-08T09:01:00Z';seed.notes[0].cards[0].state.state=2;
 f.api=new DemoAdapter({timeZone:'UTC',fixture:seed,now:()=>Date.now()}); queries=new QueryClient({defaultOptions:{queries:{retry:false}}});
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

it.each(['time before due','same card remains mounted','timer only','reopen after due'])('Review now action follows the stored exact due instant: %s',async kind=>{
 await mount();
 const card=(await f.api!.getCard(first)).cards[0];expect(card.state.due).toBe('2026-12-08T09:01:00Z');expect(button('Review now')).toBeUndefined();
 if(kind!=='time before due'){
  vi.setSystemTime(new Date('2026-12-08T09:02:00Z'));
  if(kind==='reopen after due'){await act(async()=>{await router.navigate('/paths');});await act(async()=>{await router.navigate('/cards/'+first);});}
  if(kind==='timer only'){await act(async()=>{await vi.advanceTimersByTimeAsync(30_000);});}
  else await act(async()=>{await queries.invalidateQueries({queryKey:['card',first]});window.dispatchEvent(new Event('focus'));});
 }
 const eligible=await f.api!.getExactReviewCard(card.cardId,true),action=!!button('Review now');
 console.log('scheduled single-card entry point',kind,{instant:card.state.due,now:new Date().toISOString(),admitted:eligible?.cardId===card.cardId,action});
 if(kind!=='time before due')expect(eligible?.cardId).toBe(card.cardId);
 // Query notifications may reach React after the refetch promise resolves.
 await vi.waitFor(async()=>{await act(async()=>{});expect(!!button('Review now')).toBe(kind!=='time before due');},{timeout:2000});
});
