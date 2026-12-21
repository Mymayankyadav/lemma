import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {createMemoryRouter,RouterProvider,useLocation} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import ReviewHubV7 from '../../../src/features/review/v7/ReviewHubV7';

const fixture=vi.hoisted(()=>({
 start:vi.fn(),homeAvailable:true,
 nodes:[
  {key:'project:proofs',label:'Proofs',due:2,children:[
   {key:'cp:proofs:A',label:'Checkpoint A',due:1,children:[]},
   {key:'cp:proofs:B',label:'Checkpoint B',due:1,children:[]},
  ]},
  {key:'project:algebra',label:'Algebra',due:1,children:[]},
 ],
 cards:[
  {cardId:'card-a',projectSlug:'proofs',checkpointCode:'A',state:{state:2}},
  {cardId:'card-b',projectSlug:'proofs',checkpointCode:'B',state:{state:2}},
  {cardId:'card-c',projectSlug:'algebra',checkpointCode:null,state:{state:2}},
 ],
}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/hooks',()=>({
 useDeckTree:()=>({data:fixture.nodes,isSuccess:true}),useReviewItems:()=>({data:fixture.cards}),
 useSettings:()=>({data:{reviewsPerDay:100,timeZone:'UTC'},isSuccess:true}),
 useHome:()=>fixture.homeAvailable?{data:{projects:[{id:'path-p',slug:'proofs',subject:{name:'Mathematics'}}]}}:{data:undefined,isError:true},
 useInsightData:()=>({data:{reviews:[]}}),
}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:[]})}));
vi.mock('../../../src/data/mode',async load=>({...await load<typeof import('../../../src/data/mode')>(),getMode:()=> 'demo'}));
vi.mock('../../../src/features/review-run/v6/adapter',()=>({resumeRun:async()=>null,currentSettingsVersion:async()=>1,startRun:fixture.start}));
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
function Location(){const location=useLocation();return <output aria-label="Location">{location.pathname+location.search}</output>;}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});fixture.homeAvailable=true;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});

it.each([['stay','/review/run?run=synthetic-a'],['leave','/paths']])('a delayed start after %s honors the current route',async(action,expected)=>{
 let release!:()=>void;
 fixture.start.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({id:'synthetic-a'});}));
 const router=createMemoryRouter([
  {path:'/review',element:<><ReviewHubV7/><Location/></>},
  {path:'/paths',element:<><h1>Your paths</h1><Location/></>},
  {path:'/review/run',element:<><h1>Review round</h1><Location/></>},
 ],{initialEntries:['/review?path=proofs']});
 try{
  await act(async()=>root.render(<RouterProvider router={router}/>));
  const start=[...host.querySelectorAll('button')].find(button=>button.textContent==='Start review');
  expect(start).toBeTruthy();await act(async()=>start!.click());
  expect(fixture.start).toHaveBeenCalled();
  if(action==='leave')await act(async()=>{await router.navigate('/paths');});
  await act(async()=>release());
  console.log(action,'final route',router.state.location.pathname+router.state.location.search);
  expect(router.state.location.pathname+router.state.location.search).toBe(expected);
 }finally{router.dispose();fixture.start.mockReset();}
});
