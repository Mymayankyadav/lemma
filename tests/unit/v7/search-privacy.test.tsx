import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';
import {setMoneyApiForTests} from '../../../src/data/money';
import {createDemoMoneyApi,entriesPage} from '../../../src/data/money/demo';
import {buildMoneyPersona,moneyId} from '../../../src/data/money/persona';
import {getMoneyOwnerSession} from '../../../src/data/money/session';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {V8Entries} from '../../../src/features/money/V8Entries';
import {SnackbarProvider} from '../../../src/ui/v8';
import {readRoomRecent,rememberRoomItem} from '../../../src/ui/v7/room';

const f=vi.hoisted(()=>({home:{projects:[] as any[],due:0},atlas:{concepts:[]},room:false}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:f.home}),useAtlas:()=>({data:f.atlas})}));
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:async()=>null,searchCards:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[]})})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/data/money/session',async importOriginal=>({
 ...await importOriginal<typeof import('../../../src/data/money/session')>(),
 getMoneyOwnerSession:vi.fn(),
}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='v7Room'&&f.room}));
let root:Root,host:HTMLElement,client:QueryClient;
const privateItem={id:'path:private',group:'Paths' as const,title:'PRIVATE_OWNER_A_TITLE',parent:'Private A subject',to:'/p/private'};
const render=(query?:string)=>act(async()=>root.render(<QueryClientProvider client={client}>
 <SearchSheet onPick={()=>{}} initial={query===undefined?undefined:{query,activeId:null,expanded:[]}}/>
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
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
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

it('OS-L54 keeps live Money Entries typing, clearing, and results on the device', async () => {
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
  await type('PRIVATE_MONEY_QUERY_17');
  expect(host.textContent).toContain('No entries in this view');
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!.click());
  expect(host.textContent).toContain('Groceries');
  expect(listEntries).toHaveBeenCalledTimes(1);
  expect(from).toHaveBeenCalledTimes(1);
  expect(metadata.abortSignal).toHaveBeenCalledTimes(1);
  expect(request).not.toHaveBeenCalled();
  expect(location.href).toBe(initialUrl);
  expect(JSON.stringify(client.getQueryCache().getAll().map(query=>query.queryKey))).not.toMatch(/PRIVATE_MONEY_QUERY_17|chai|deposit|apartment/i);
 } finally {
  setMoneyApiForTests();
  vi.unstubAllGlobals();
 }
});
