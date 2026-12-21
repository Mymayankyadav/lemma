import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';

// The Search options must not change identity on every render. If they do, each render restarts the
// search, its synchronous first rows render again, and the sheet never settles. useHome fails loudly
// past a bound so that a render loop fails here instead of stalling the worker.
const f=vi.hoisted(()=>({actionBar:false,reads:0,index:vi.fn()}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>{
  if(++f.reads>200)throw new Error('Search kept rendering');
  // A fresh list on every read, as a mocked or refetched hook can return.
  return {data:{projects:[],due:0}};
}}));
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:vi.fn()})}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:f.index}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='universalSearch'||(name==='actionBar'&&f.actionBar)}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>true}));
vi.mock('../../../src/features/money/amountReveal',()=>({useAmountsRevealed:()=>false}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null}),useNow:()=>Date.now()}));
vi.mock('../../../src/features/search/browserProviders',()=>({
  browserSearchProviders:[],hasBrowserSearch:()=>false,hasBrowserSuggestions:()=>false,hasBrowserSearchSettings:()=>false,
}));

let host:HTMLElement,root:Root,client:QueryClient;
const render=(query:string)=>act(async()=>{
  root.render(<QueryClientProvider client={client}><SearchSheet initial={{query,activeId:null,expanded:[]}}
    onPick={vi.fn()} onClose={vi.fn()}/></QueryClientProvider>);
});
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=0');
  publishAuth({id:'owner'});f.actionBar=false;f.reads=0;f.index.mockResolvedValue([]);
  host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();client.clear();publishAuth(null);vi.resetAllMocks();
});

it('settles with the action bar off when the home list changes identity on each read',async()=>{
  await render('orchid');
  expect(host.querySelector('[role=combobox]')).not.toBeNull();
  expect(f.index).toHaveBeenCalledExactlyOnceWith('orchid',expect.anything());
  expect(f.reads).toBeLessThan(50);
});
