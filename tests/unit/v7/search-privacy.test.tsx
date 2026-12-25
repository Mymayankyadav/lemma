import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import type {SearchSnapshot} from '../../../src/app/v7/searchModel';
import {publishAuth} from '../../../src/data/authBoundary';
import {setMoneyApiForTests} from '../../../src/data/money';
import {normalizeMoneySnapshot} from '../../../src/data/money/api';
import {createDemoMoneyApi,entriesPage} from '../../../src/data/money/demo';
import {buildMoneyPersona,MONEY_PERSONA_AS_OF,moneyId} from '../../../src/data/money/persona';
import {getMoneyOwnerSession} from '../../../src/data/money/session';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {V8Entries} from '../../../src/features/money/V8Entries';
import {SnackbarProvider} from '../../../src/ui/v8';
import {readRoomRecent,rememberRoomItem} from '../../../src/ui/v7/room';
import type {MoneySnapshot} from '../../../src/data/money/contract';
import recorded from '../money-files/fixtures/live-snapshot.json';

const f=vi.hoisted(()=>({home:{projects:[] as any[],due:0},atlas:{concepts:[]},room:false,actionBar:false,universal:false,money:false,locked:false,
 snapshot:undefined as MoneySnapshot|undefined,pending:false,rpc:vi.fn(),suggest:vi.fn()}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:f.home}),useAtlas:()=>({data:f.atlas})}));
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:async()=>null,searchCards:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[]})})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/data/money/session',async importOriginal=>({
 ...await importOriginal<typeof import('../../../src/data/money/session')>(),
 getMoneyOwnerSession:vi.fn(),
}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='actionBar'?f.actionBar:name==='v7Room'?f.room:name==='universalSearch'?f.universal:name.startsWith('money')?f.money:false}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({data:f.snapshot,isFetching:f.pending,refetch:vi.fn()})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>f.locked}));
vi.mock('../../../src/features/money/amountReveal',async importOriginal=>({
 ...await importOriginal<typeof import('../../../src/features/money/amountReveal')>(),
 useAmountsRevealed:()=>false,
}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:f.rpc}));
vi.mock('../../../src/features/search/browserProviders',()=>({
 browserSearchProviders:[{id:'phone',budgetMs:300,search:f.suggest}],hasBrowserSearch:()=>true,hasBrowserSuggestions:()=>true,
 hasBrowserSearchSettings:()=>false,openBrowserSearchSettings:vi.fn(),
}));
let root:Root,host:HTMLElement,client:QueryClient;
const privateItem={id:'path:private',group:'Paths' as const,title:'PRIVATE_OWNER_A_TITLE',parent:'Private A subject',to:'/p/private'};
const render=(query?:string,moneyOnly=false)=>act(async()=>root.render(<QueryClientProvider client={client}>
 <SearchSheet onPick={()=>{}} moneyOnly={moneyOnly} initial={query===undefined?undefined:{query,activeId:null,expanded:[]}}/>
</QueryClientProvider>));
async function reopen(){await act(async()=>root.unmount());root=createRoot(host);await render();}
async function rememberThroughSearch(){
 f.home={projects:[{id:'p',slug:'private',title:privateItem.title,subject:{name:privateItem.parent},system:false}],due:0};
 await render('PRIVATE_OWNER_A');
 const found=[...host.querySelectorAll('button')].find(button=>button.textContent?.includes(privateItem.title));
 expect(found).toBeDefined();await act(async()=>found!.click());
 f.home={projects:[],due:0};await reopen();expect(host.textContent).toContain(privateItem.title);
}
beforeEach(()=>{
 localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=0');
 publishAuth(null);publishAuth({id:'owner-a'});f.home={projects:[],due:0};f.room=false;
 f.actionBar=false;f.universal=false;f.money=false;f.locked=false;f.snapshot=undefined;f.pending=false;f.rpc.mockReset().mockResolvedValue([]);f.suggest.mockReset().mockResolvedValue([]);
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});

describe('OS-L44 S-14 private Money search',()=>{
 it.each(['spent on food in November','balance','last payment to Uber','can I afford ₹2,000 headphones','/log ₹250 lunch',
  'last paid to Uber','current balance in Cash','received from Employer this month','spending allowance','available balance',
  'Office reimbursement 125 /-','125 /-'])(
  'does not send %s to the index, native suggestions, web or Ask',async query=>{
   f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
   const opened=vi.spyOn(window,'open').mockReturnValue(null);
   await render(query);
   expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
   const field=host.querySelector('input')!;
   await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
   expect(opened).not.toHaveBeenCalled();
   expect([...host.querySelectorAll('[role="option"]')].some(row=>row.textContent?.includes('Search the web'))).toBe(false);
   expect([...host.querySelectorAll('[role="option"]')].some(row=>row.textContent?.includes('Ask Claude'))).toBe(false);
  });
 it.each(['disabled','locked','loading'] as const)('keeps every parsed Money phrase local when Money is %s',async state=>{
  f.universal=true;f.money=state!=='disabled';f.locked=state==='locked';f.pending=state==='loading';
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render('@web last paid to Uber');
  const field=host.querySelector('input')!;
  await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();expect(opened).not.toHaveBeenCalled();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
 });
 it.each(['250','-250','−250','+250'])('keeps the matching ledger amount %s private before considering calculator actions',async query=>{
  f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
  const entry=f.snapshot.entries.find(row=>row.kind==='expense')!;
  entry.amountMinor=-25000;entry.merchantText='Private amount fixture';
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render(query);
  const field=host.querySelector('input')!;
  expect(host.querySelector('[role="option"][data-group="Answers"]')).toBeNull();
  expect(host.querySelector('[role="option"][data-group="Web"]')).toBeNull();
  expect(host.querySelector('[role="option"][data-group="Ask"]')).toBeNull();
  await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();expect(opened).not.toHaveBeenCalled();
  expect(host.querySelector('[role="listbox"]')?.textContent).not.toContain('250');
 });
 it.each([false,true].flatMap(hidden=>['Office reimbursement 125 /-','125 /-'].map(query=>({hidden,query}))))(
  'classifies raw Money notes before masking when hidden=$hidden and query=$query',async({hidden,query})=>{
   f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();f.snapshot.settings.blurAmounts=hidden;
   const entry=f.snapshot.entries.find(row=>row.kind==='expense')!;
   entry.amountMinor=-12500;entry.merchantText='Private vendor 125 /-';entry.noteText='Office reimbursement 125 /-';
   const opened=vi.spyOn(window,'open').mockReturnValue(null);
   await render(query);
   const list=host.querySelector('[role="listbox"]')!;
   expect(list.textContent).toContain('Private vendor');
   expect(list.querySelector('[data-group="Web"]')).toBeNull();
   expect(list.querySelector('[data-group="Ask"]')).toBeNull();
   if(hidden)expect(list.innerHTML).not.toContain('125');
   else expect(list.textContent).toContain('125 /-');
   await act(async()=>host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
   expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();expect(opened).not.toHaveBeenCalled();
  });
 it('waits for the local snapshot before classifying a bare payee',async()=>{
  f.universal=true;f.money=true;f.pending=true;
  await render('Chai');expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
  f.snapshot=buildMoneyPersona();f.pending=false;
  await render('Chai');
  expect(host.textContent).toContain('Chai');expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
 });
 it.each(['locked','unavailable'] as const)('keeps payee questions local when Money starts %s',async state=>{
  f.universal=true;f.money=true;f.locked=state==='locked';f.snapshot=undefined;f.pending=false;
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render('@web last payment to Chai');
  const field=host.querySelector('input')!;
  await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();expect(opened).not.toHaveBeenCalled();
  expect(host.querySelector('[role="option"][data-group="Web"]')).toBeNull();
  expect(host.querySelector('[role="option"][data-group="Ask"]')).toBeNull();
  expect(host.textContent).toContain(state==='locked'?'Unlock Money':'Money could not be loaded');
 });
 it.each(['locked','unavailable'] as const)('still searches Lemma, the Web, and Ask for ordinary text when Money starts %s',async state=>{
  f.universal=true;f.money=true;f.locked=state==='locked';
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render('@lemma eigenvalues');
  expect(f.rpc).toHaveBeenCalledExactlyOnceWith('eigenvalues',expect.anything());
  expect(host.querySelector('[role="option"][data-group="Ask"]')?.textContent).toContain('eigenvalues');
  const web=[...host.querySelectorAll('button')].find(button=>button.textContent==='Web')!;
  await act(async()=>web.click());
  expect(web.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('[role="option"][data-group="Web"]')?.textContent).toContain('eigenvalues');
  const field=host.querySelector('input')!;
  await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(opened).toHaveBeenCalledExactlyOnceWith('https://www.google.com/search?q=eigenvalues','_blank','noopener,noreferrer');
 });
 it('uses a cached ledger only to recognize a payee while Money is locked',async()=>{
  f.universal=true;f.money=true;f.locked=true;f.snapshot=buildMoneyPersona();
  f.snapshot.entries.find(row=>row.kind==='expense')!.merchantText='Local fixture payee';
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render('Local fixture payee');
  const field=host.querySelector('input')!;
  await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();expect(opened).not.toHaveBeenCalled();
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
 });
 it('keeps a restored Money match private after the snapshot has been cleared',async()=>{
  f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
  f.snapshot.entries.find(row=>row.kind==='expense')!.merchantText='Local fixture payee';
  let saved:SearchSnapshot|undefined;
  const view=(initial?:SearchSnapshot)=> <QueryClientProvider client={client}>
   <SearchSheet initial={initial} onPick={(_item,snapshot)=>{saved=snapshot;}}/>
  </QueryClientProvider>;
  await act(async()=>root.render(view({query:'Local fixture payee',activeId:null,expanded:[]})));
  const match=host.querySelector<HTMLButtonElement>('[data-group="Money"]')!;
  expect(match.textContent).toContain('Local fixture payee');
  await act(async()=>match.click());
  expect(saved?.universal?.privateMoney).toBe(true);
  await act(async()=>root.unmount());
  f.snapshot=undefined;f.locked=true;root=createRoot(host);
  await act(async()=>root.render(view(saved)));
  expect(host.querySelector('input')?.value).toBe('Local fixture payee');
  expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
 });
 it('keeps maths available in Money scope and clearing the chip enables ordinary search',async()=>{
  f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
  await render('12% of 4,850',true);
  expect(host.textContent).toContain('582');expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
  const all=[...host.querySelectorAll('button')].find(button=>button.textContent==='All')!;
  await act(async()=>all.click());
  const field=host.querySelector('input')!;
  await act(async()=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field,'eigenvalues');
   field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  expect(f.rpc).toHaveBeenCalledWith('eigenvalues',expect.anything());
 });
 it('hides Money amounts and immediately discards Money rows when the app locks',async()=>{
  f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
  const entry=f.snapshot.entries.find(row=>row.kind==='expense')!;entry.merchantText='Private lunch ₹120';entry.noteText='Private lunch';
  await render('Private lunch');
  expect(host.textContent).toContain('Private lunch');
  expect(host.textContent).not.toContain('₹120');
  expect(host.querySelector('[role="listbox"]')?.innerHTML).not.toContain('₹120');
  f.locked=true;await render('Private lunch');
  expect(host.textContent).not.toContain('Private lunch ₹');
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
 });
 it('clearing the Money chip searches the same ordinary text everywhere',async()=>{
  f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
  await render('eigenvalues',true);expect(f.rpc).not.toHaveBeenCalled();
  const all=[...host.querySelectorAll('button')].find(button=>button.textContent==='All')!;
  await act(async()=>all.click());
  expect(f.rpc).toHaveBeenCalledWith('eigenvalues',expect.anything());
 });
 it('clears a typed Money prefix even when the opener already selected Money',async()=>{
  f.universal=true;f.money=true;f.snapshot=buildMoneyPersona();
  await render('@money eigenvalues',true);expect(f.rpc).not.toHaveBeenCalled();
  const all=[...host.querySelectorAll('button')].find(button=>button.textContent==='All')!;
  await act(async()=>all.click());
  expect(host.querySelector('input')!.value).toBe('eigenvalues');
  expect(all.getAttribute('aria-pressed')).toBe('true');
  expect(f.rpc).toHaveBeenCalledWith('eigenvalues',expect.anything());
 });
});
afterEach(async()=>{await act(async()=>root.unmount());client.clear();host.remove();publishAuth(null);vi.restoreAllMocks();});

describe('private navigation recents (#1758)',()=>{
 it.each([false,true])('discards rendered and persisted A recents at sign-out and owner changes (room=%s)',async room=>{
  f.room=room;await rememberThroughSearch();
  await act(async()=>publishAuth(null));await render();
  expect(host.textContent).not.toContain(privateItem.title);
  await act(async()=>publishAuth({id:'owner-b'}));await render();
  expect(host.textContent).not.toContain(privateItem.title);
  await reopen();expect(host.textContent).not.toContain(privateItem.title);
  await act(async()=>publishAuth({id:'owner-a'}));await render();
  expect(host.textContent).toContain(privateItem.title);
 });
 it('isolates live history from demo history and demo profiles',async()=>{
  await rememberThroughSearch();history.replaceState({},'','/?demo=1');await render();
  expect(host.textContent).not.toContain(privateItem.title);
  rememberRoomItem({...privateItem,title:'DEMO_ONLY'});expect(readRoomRecent()[0]?.title).toBe('DEMO_ONLY');
  history.replaceState({},'','/?demo=stress');expect(readRoomRecent()).toEqual([]);
  history.replaceState({},'','/?demo=0');expect(readRoomRecent()).toEqual([]);
 });
 it('never adopts the legacy unowned history even for the first authenticated reader',async()=>{
  for(const key of ['lemma.v7.recent','lemma.v7.room.recent'])localStorage.setItem(key,JSON.stringify([privateItem]));
  await render();expect(host.textContent).not.toContain(privateItem.title);
  expect(readRoomRecent()).toEqual([]);
  expect(localStorage.getItem('lemma.v7.recent')).toBeNull();
  expect(localStorage.getItem('lemma.v7.room.recent')).toBeNull();
 });
 it('does not remember private room titles while signed out',()=>{
  publishAuth(null);rememberRoomItem(privateItem);expect(readRoomRecent()).toEqual([]);
  publishAuth({id:'owner-b'});expect(readRoomRecent()).toEqual([]);
 });
});

describe('bills beyond the snapshot page',()=>{
 const bill=(id:number,patch:object)=>({id:moneyId(id),version:1,label:'Water',kind:'bill',amount_minor:10_000,due_on:'2026-01-05',
  account_id:null,series_id:null,entry_id:null,status:'paid',autopay:false,grade:'reported',statement_on:null,minimum_due_minor:null,
  unbilled_minor:null,unbilled_on:null,...patch});
 const coming=[bill(1201,{version:2,label:'Harbour rent',amount_minor:1_250_000,due_on:'2027-02-05',status:'scheduled'}),
  bill(1202,{label:'Music lessons',amount_minor:90_000,due_on:'2027-01-20',status:'scheduled'}),
  bill(1203,{label:'Salary',kind:'income',amount_minor:5_000_000,due_on:'2027-01-01',status:'scheduled'})];
 /** The server sends the 50 earliest due dates and the complete list separately. */
 function ledger(paid:number,answer:()=>Promise<{data:unknown;error:unknown}>){
  const rows=[...Array.from({length:paid},(_,n)=>bill(1100+n,{})),...coming].slice(0,50);
  f.universal=true;f.money=true;f.snapshot={...normalizeMoneySnapshot({...recorded,obligations:rows}),mode:'live'};
  const from=vi.fn((table:string)=>{
   const request:Record<string,unknown>={};
   for(const step of ['select','eq','or','neq','order','limit','gt'])request[step]=()=>request;
   request.abortSignal=()=>table==='money_obligations'?answer():Promise.resolve({data:[],error:null});
   return request;
  });
  vi.mocked(getMoneyOwnerSession).mockReset().mockResolvedValue({
   owner:'owner-a',assertCurrent:vi.fn(),client:{from},
  } as unknown as Awaited<ReturnType<typeof getMoneyOwnerSession>>);
  return from;
 }
 async function settle(ready=()=>{}){
  for(let tries=0;;tries++){
   await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5));});
   try{expect(client.isFetching()).toBe(0);ready();return;}catch(error){if(tries>99)throw error;}
  }
 }
 const titles=()=>[...host.querySelectorAll('[role="option"]')].map(row=>row.textContent);

 it('answers from the complete list after a long paid history',async()=>{
  ledger(55,async()=>({data:coming,error:null}));
  await render('next bills');
  await settle(()=>expect(titles()[0]).toContain('Music lessons'));
  expect(titles()[0]).toContain('Next due Wed, 20 Jan 2027');
  expect(titles()[1]).toContain('Harbour rent');
  expect(host.textContent).not.toMatch(/No upcoming bills|Salary/);
 });
 it('knows a later bill by its name, waits for the list and shows nothing after a lock',async()=>{
  let finish!:(value:{data:unknown;error:unknown})=>void;
  ledger(55,()=>new Promise(resolve=>{finish=resolve;}));
  await render('Harbour rent');
  await act(async()=>{await vi.waitFor(()=>expect(finish).toBeDefined());});
  expect(host.textContent).toContain('Preparing private Money search…');
  await act(async()=>finish({data:coming,error:null}));
  await settle(()=>expect(titles()[0]).toContain('Harbour rent'));
  f.locked=true;await render('Harbour rent');
  expect(titles()).toEqual([]);
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();
 });
 it('does not say there are no bills when the complete list is unavailable',async()=>{
  ledger(55,async()=>({data:null,error:new Error('offline')}));
  await render('next bills');await settle();
  expect(titles()[0]).toContain('No upcoming bills in the available snapshot');
  await act(async()=>root.unmount());root=createRoot(host);
  await render('eigenvalues');
  await settle(()=>expect(f.rpc).toHaveBeenCalledWith('eigenvalues',expect.anything()));
 });
 it('uses a short snapshot list as it is, and reads nothing while Money is locked',async()=>{
  const from=ledger(40,async()=>({data:[],error:null}));
  await render('next bills');await settle();
  expect(titles()[0]).toContain('Music lessons');
  await act(async()=>root.unmount());root=createRoot(host);
  const locked=ledger(55,async()=>({data:coming,error:null}));f.locked=true;
  await render('next bills');await settle();
  expect(from).not.toHaveBeenCalled();expect(locked).not.toHaveBeenCalled();
 });
});

it('OS-L54 keeps live Money Entries typing, clearing, and results on the device', async () => {
 vi.useFakeTimers({toFake:['Date']});
 vi.setSystemTime(new Date(MONEY_PERSONA_AS_OF));
 const snapshot={...buildMoneyPersona(),mode:'live' as const};
 const chai=snapshot.entries.find(row=>row.id===moneyId(24))!;
 chai.classificationId=moneyId(901);
 chai.noteText='Apartment';
 const api={...createDemoMoneyApi(),mode:'live' as const};
 const listEntries=vi.spyOn(api,'listEntries').mockImplementation(async query=>entriesPage(snapshot.entries,query));
 const metadata={
  select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),in:vi.fn().mockReturnThis(),
  abortSignal:vi.fn().mockResolvedValue({data:[{id:chai.id,description_text:'January deposit'}],error:null}),
 };
 const from=vi.fn().mockReturnValue(metadata);
 vi.mocked(getMoneyOwnerSession).mockResolvedValue({
  owner:'owner-a',assertCurrent:vi.fn(),client:{from},
 } as unknown as Awaited<ReturnType<typeof getMoneyOwnerSession>>);
 const request=vi.fn();
 const initialUrl=location.href;
 const ledgerPath={pathname:'/money/spend',state:{moneyEntryRange:{fromOn:'2026-11-01',toOn:'2026-11-30'}}};
 setMoneyApiForTests(api);
 vi.stubGlobal('fetch',request);
 try {
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[ledgerPath]}>
   <SnackbarProvider><MoneyPrivacyProvider><V8Entries snapshot={snapshot}/></MoneyPrivacyProvider></SnackbarProvider>
  </MemoryRouter></QueryClientProvider>));
  await act(async()=>{await vi.waitFor(()=>expect(client.isFetching()).toBe(0));});
  const civilDate=expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/);
  expect(listEntries).toHaveBeenCalledExactlyOnceWith({fromOn:civilDate,toOn:civilDate,cursor:undefined,limit:50});
  expect(from).toHaveBeenCalledExactlyOnceWith('money_entries');
  expect(metadata.select).toHaveBeenCalledExactlyOnceWith('id,description_text');
  expect(metadata.eq).toHaveBeenCalledExactlyOnceWith('user_id','owner-a');
  expect(metadata.in).toHaveBeenCalledExactlyOnceWith('id',[chai.id]);
  expect(metadata.abortSignal).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain('Groceries');
  const field=host.querySelector<HTMLInputElement>('input[aria-label="Search entries"]')!;
  const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
  async function type(value:string) {
   await act(async()=>{
    setValue.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
   });
  }
  await type('chai');
  expect(host.textContent).toContain('Chai');
  expect(host.textContent).not.toContain('Groceries');
  await type('deposit');
  expect(host.textContent).toContain('Chai');
  expect(host.textContent).not.toContain('January deposit');
  await type('apartment');
  expect(host.textContent).toContain('Chai');
  await type('food in November');
  expect(host.textContent).toContain('Groceries');
  expect(host.textContent).not.toContain('Chai');
  await type('over 500 last week');
  expect(host.textContent).toContain('Notebooks');
  expect(host.textContent).not.toContain('Chai');
  await type('PRIVATE_MONEY_QUERY_17');
  expect(host.textContent).toContain('No entries in this view');
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click());
  expect(host.textContent).toContain('Groceries');
  expect(listEntries).toHaveBeenCalledTimes(1);
  expect(from).toHaveBeenCalledTimes(1);
  expect(metadata.abortSignal).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(location.href).toBe(initialUrl);
  expect(JSON.stringify(client.getQueryCache().getAll().map(query=>query.queryKey))).not.toMatch(/PRIVATE_MONEY_QUERY_17|chai|deposit|apartment|food in November|over 500 last week/i);
 } finally {
  setMoneyApiForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
 }
});

it.each(['task Ask about supplier', 'note draft contents', 'last paid to Chai'])(
 'OS-L86 keeps protected requests on device with actionBar enabled · %s', async query=>{
  f.universal=true;f.actionBar=true;f.money=true;f.locked=true;
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render(query);
  const field=host.querySelector('input')!;
  await act(async()=>field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(f.rpc).not.toHaveBeenCalled();expect(f.suggest).not.toHaveBeenCalled();expect(opened).not.toHaveBeenCalled();
  expect(host.querySelector('[data-group="Ask"],[data-group="Web"]')).toBeNull();
  if(query.startsWith('last'))expect(host.textContent).toContain('Unlock Money to see results');
 });
