import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,useLocation} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import ReviewHubV7 from '../../../src/features/review/v7/ReviewHubV7';
import type {QueueFilter} from '../../../src/data/types';

const fixture=vi.hoisted(()=>({
 start:vi.fn(),refetch:async()=>{},homeAvailable:true,reviewsPerDay:100,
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
 useDeckTree:()=>({data:fixture.nodes,isSuccess:true,refetch:fixture.refetch}),
 useReviewPreview:(filter:QueueFilter|null)=>({refetch:fixture.refetch,data:filter?fixture.cards.filter(card=>
  !filter.decks.length||filter.decks.includes(`project:${card.projectSlug}`)||
  filter.decks.includes(`cp:${card.projectSlug}:${card.checkpointCode}`)):undefined}),
 useSettings:()=>({data:{reviewsPerDay:fixture.reviewsPerDay,timeZone:'UTC'},isSuccess:true}),
 useHome:()=>fixture.homeAvailable?{data:{projects:[{id:'path-p',slug:'proofs',subject:{name:'Mathematics'}}]}}:{data:undefined,isError:true},
 useInsightData:()=>({data:{reviews:[]}}),
}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:[]})}));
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
function Location(){const location=useLocation();return <output aria-label="Location">{location.pathname+location.search}</output>;}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});fixture.homeAvailable=true;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
async function render(path='/review?path=proofs'){
 await act(async()=>root.render(<MemoryRouter initialEntries={[path]}><ReviewHubV7/><Location/></MemoryRouter>));
}
async function press(label:string){
 const button=[...host.querySelectorAll('button')].find(button=>button.textContent===label);
 expect(button,'button '+label).toBeDefined();await act(async()=>button!.click());
}
const count=()=>host.querySelector('[aria-label="Cards in this round"]')?.textContent;

it('starts the displayed customized cohort from a saved path URL',async()=>{
 await render();expect(count()).toBe('2');await press('Customise this round');
 await act(async()=>{
  (host.querySelector('input[aria-label="Checkpoint A · 1 due"]') as HTMLInputElement).click();
 });
 expect(count()).toBe('1');
 await act(async()=>{(host.querySelector('input[aria-label="Algebra"]') as HTMLInputElement).click();});
 expect(count()).toBe('2');await press('Done');await press('Start review');
 expect(fixture.start).toHaveBeenCalledWith([fixture.cards[1],fixture.cards[2]],['cp:proofs:B','project:algebra']);
});

it('can start the displayed path when the unrelated home summary is unavailable',async()=>{
 fixture.homeAvailable=false;await render();expect(count()).toBe('2');await press('Start review');
 expect(fixture.start).toHaveBeenCalledWith(fixture.cards.slice(0,2),['project:proofs']);
});

it('resetting to all decks clears the saved path scope and includes the other path',async()=>{
 await render();await press('Customise this round');await press('Reset to all decks');
 expect(host.querySelector('[aria-label="Location"]')?.textContent).toBe('/review');
 expect(count()).toBe('3');await press('Done');await press('Start review');
 expect(fixture.start).toHaveBeenCalledWith(fixture.cards,[]);
});

it('keeps an empty saved path empty rather than selecting unrelated cards',async()=>{
 await render('/review?path=empty');expect(count()).toBe('0');
 const start=host.querySelector('button[aria-label="Start review, 0 cards"]') as HTMLButtonElement;
 expect(start.disabled).toBe(true);await press('Start review');expect(fixture.start).not.toHaveBeenCalled();
});

it('selects a checkpoint without admitting its path’s unassigned cards',async()=>{
 const algebra=fixture.nodes[1];
 const checkpointCard={...fixture.cards[2],cardId:'algebra-checkpoint',checkpointCode:'C'};
 algebra.children.push({key:'cp:algebra:C',label:'Checkpoint C',due:1,children:[]});
 algebra.due++;
 fixture.cards.push(checkpointCard);
 try{
  await render();
  await press('Customise this round');
  await act(async()=>host.querySelector<HTMLInputElement>('input[aria-label="Proofs"]')!.click());
  await act(async()=>host.querySelector<HTMLInputElement>('input[aria-label="Checkpoint C · 1 due"]')!.click());
  expect(count()).toBe('1');
  await press('Done');
  await press('Start review');
  expect(fixture.start).toHaveBeenCalledWith([checkpointCard],['cp:algebra:C']);
 }finally{fixture.cards.pop();algebra.children.pop();algebra.due--;}
});

it('previews the exact prefix that a large selected round can admit',async()=>{
 const originalLength=fixture.cards.length;
 const extra=Array.from({length:1440},(_,index)=>({...fixture.cards[2],cardId:'algebra-'+index}));
 fixture.cards.push(...extra);
 fixture.nodes[1].due+=extra.length;
 fixture.reviewsPerDay=2000;
 try{
  await render('/review?path=algebra');
  expect(count()).toBe('1440');
  await press('Start review');
  expect(fixture.start).toHaveBeenCalledWith([fixture.cards[2],...extra.slice(0,-1)],['project:algebra']);
 }finally{fixture.cards.splice(originalLength);fixture.nodes[1].due-=extra.length;fixture.reviewsPerDay=100;}
});

it('checks newly eligible checkpoints when the whole path is selected',async()=>{
 const originalNodes=fixture.nodes,originalLength=fixture.cards.length;
 const extra={...fixture.cards[0],cardId:'card-new',checkpointCode:'C'};
 try{
  await render('/review');await press('Customise this round');
  await act(async()=>host.querySelector<HTMLInputElement>('input[aria-label="Algebra"]')!.click());
  fixture.cards.push(extra);
  fixture.nodes=originalNodes.map(node=>node.key!=='project:proofs'?node:{...node,due:node.due+1,
   children:[...node.children,{key:'cp:proofs:C',label:'Checkpoint C',due:1,children:[]}]});
  await render('/review');
  expect(host.querySelector<HTMLInputElement>('input[aria-label="Checkpoint C · 1 due"]')?.checked).toBe(true);
  expect(count()).toBe('3');
 }finally{fixture.nodes=originalNodes;fixture.cards.splice(originalLength);}
});

it('keeps Start disabled when partial selection exceeds the saved run deck limit',async()=>{
 fixture.nodes.push(...Array.from({length:256},(_,index)=>({
  key:'project:deck-'+index,label:'Deck '+index,due:1,children:[],
 })));
 try{
  await render('/review');
  expect(count()).toBe('3');
  const lastDeck=host.querySelector<HTMLInputElement>('input[aria-label="Deck 255 · 1 due"]')!;
  await act(async()=>lastDeck.click());
  expect(host.textContent).toContain('Choose 256 decks or fewer to start a round');
  const start=host.querySelector<HTMLButtonElement>('button[aria-label="Start review, 0 cards"]')!;
  expect(start.disabled).toBe(true);
  start.click();
  expect(fixture.start).not.toHaveBeenCalled();
  await act(async()=>lastDeck.click());
  expect(count()).toBe('3');
  await press('Start review');
  expect(fixture.start).toHaveBeenCalledWith(fixture.cards,[]);
 }finally{fixture.nodes.splice(2);}
});
