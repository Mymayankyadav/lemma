import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {SearchPrivacy} from '../../../src/features/settings/v7/SearchPrivacy';
import {publishAuth} from '../../../src/data/authBoundary';
import {readSearchHistory,rememberSearchRow,togglePinnedSearchRow} from '../../../src/features/search/history';
import type {SearchDocument} from '../../../src/data/search/searchEverything';
import type {SearchRow} from '../../../src/features/search/types';

const f=vi.hoisted(()=>({rpc:vi.fn(),phone:vi.fn(),pick:vi.fn(),home:{projects:[],due:12}}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:f.rpc}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:f.home}),useAtlas:()=>({data:{concepts:[]}})}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>false}));
vi.mock('../../../src/features/money/amountReveal',()=>({useAmountsRevealed:()=>false}));
vi.mock('../../../src/features/search/browserProviders',()=>({browserSearchProviders:[{id:'phone',budgetMs:300,search:f.phone}],
 hasBrowserSearch:()=>true,hasBrowserSuggestions:()=>true,hasBrowserSearchSettings:()=>false,openBrowserSearchSettings:vi.fn()}));

let host:HTMLDivElement,root:Root,client:QueryClient;
const doc=(n:number):SearchDocument=>({kind:'note',ref_id:String(n),title:'Orchid '+n,snippet:'Saved note',url:'/cards/'+n,host:null,updated_at:'2026-12-01T00:00:00Z',score:.8});
const local:SearchRow={id:'local:pinned',group:'Lemma',title:'Private pinned note',score:.7,remember:true,action:{type:'navigate',to:'/cards/42'}};
const field=()=>host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options=()=>[...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
const type=async(value:string)=>act(async()=>{
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),value);
 field().dispatchEvent(new Event('input',{bubbles:true}));
});
const render=async(query='')=>act(async()=>root.render(<QueryClientProvider client={client}>
 <SearchSheet onPick={f.pick} initial={{query,activeId:null,expanded:[]}}/>
</QueryClientProvider>));
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=0&flags=universalSearch');
 publishAuth(null);publishAuth({id:'lemma-bar-owner'});
 f.rpc.mockReset().mockResolvedValue([]);f.phone.mockReset().mockResolvedValue([]);f.pick.mockReset();
 host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{await act(async()=>root.unmount());client.clear();host.remove();publishAuth(null);vi.useRealTimers();vi.restoreAllMocks();});

describe('OS-L44 mounted Lemma bar',()=>{
 it('announces group totals, limits to four, and expands the complete matching group',async()=>{
  f.rpc.mockResolvedValue(Array.from({length:6},(_,n)=>doc(n)));
  await render('orchid');
  expect(host.querySelector('[role="group"][aria-label="Lemma, 6 results"]')).not.toBeNull();
  expect(options().filter(row=>row.dataset.group==='Lemma')).toHaveLength(4);
  const all=[...host.querySelectorAll('button')].find(row=>row.textContent==='Show all 6')!;
  expect(all).toBeDefined();await act(async()=>all.click());
  expect(options().filter(row=>row.dataset.group==='Lemma')).toHaveLength(6);
  expect(options().at(-1)?.dataset.group).toBe('Ask');
 });
 it('offers true idle guidance, pins locally with a long press, and clears recents, pins and counts',async()=>{
  vi.useFakeTimers();f.rpc.mockResolvedValue([doc(1)]);
  await render('orchid');
  const note=options().find(row=>row.dataset.group==='Lemma')!;
  await act(async()=>note.dispatchEvent(new MouseEvent('pointerdown',{button:0,bubbles:true})));
  await act(async()=>vi.advanceTimersByTimeAsync(500));
  await act(async()=>note.dispatchEvent(new MouseEvent('pointerup',{button:0,bubbles:true})));
  await act(async()=>note.click());
  expect(f.pick).not.toHaveBeenCalled();
  expect(readSearchHistory().pins).toHaveLength(1);
  await act(async()=>note.click());expect(readSearchHistory().recents).toHaveLength(1);
  expect(Object.values(readSearchHistory().openCounts)).toEqual([1]);
  await type('');expect(host.textContent).toContain('12 reviews due');expect(host.textContent).toContain('Pinned');
  await act(async()=>root.render(<SearchPrivacy/>));
  const clear=[...host.querySelectorAll('button')].find(row=>row.textContent==='Clear search history')!;
  await act(async()=>clear.click());
  expect(readSearchHistory()).toEqual({recents:[],pins:[],openCounts:{}});
  expect(host.textContent).toContain('Search history cleared on this device.');
 });
 it('keeps history isolated by account and fences a stale result click at sign-out',async()=>{
  rememberSearchRow(local);togglePinnedSearchRow(local);
  await render();const prior=options().find(row=>row.textContent?.includes(local.title))!;
  expect(prior).toBeDefined();
  await act(async()=>{publishAuth({id:'another-owner'});prior.click();});
  expect(f.pick).not.toHaveBeenCalled();expect(host.textContent).not.toContain(local.title);
  expect(readSearchHistory()).toEqual({recents:[],pins:[],openCounts:{}});
  await act(async()=>publishAuth({id:'lemma-bar-owner'}));
  expect(host.textContent).toContain(local.title);
 });
});
