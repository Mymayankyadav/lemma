import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';
import {ROOM_RECENT_KEY} from '../../../src/ui/v7/room';

const bridge=vi.hoisted(()=>({available:vi.fn<()=>boolean>(),open:vi.fn<(url:string)=>Promise<'opened'|'unsupported'|'failed'>>()}));
const universal=vi.hoisted(()=>({rpc:vi.fn(),close:vi.fn()}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:universal.rpc}));
vi.mock('../../../src/platform/browser',async importOriginal=>({
 ...await importOriginal<typeof import('../../../src/platform/browser')>(),browserAvailable:bridge.available,openBrowser:bridge.open,
 browserSearchSupported:()=>false,searchBrowserLocal:async()=>[],suggestBrowser:async()=>[],openBrowserSearchSettings:async()=>false}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>false}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/data/hooks',()=>{
 const data={projects:[{slug:'reading-list',title:'arxiv.org reading list',subject:{name:'Analysis'}}]};
 return {useHome:()=>({data}),useAtlas:()=>({})};
});
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:async()=>null,searchCards:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[]})})}));

const onPick=vi.fn(),recentKey='lemma.v7.recent';
let host:HTMLDivElement,root:Root,previousUrl:string,client:QueryClient;
const field=()=>host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options=()=>[...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
const browserRow=()=>options().find(option=>option.textContent?.startsWith('Go to '));
const render=async(query:string,activeId:string|null=null,moneyOnly=false)=>{
 await act(async()=>root.render(<QueryClientProvider client={client}><SearchSheet onPick={onPick} onClose={universal.close} initial={{query,activeId,expanded:[]}} moneyOnly={moneyOnly}/></QueryClientProvider>));
};
const press=(key:string)=>act(async()=>{
 field().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
});
const typeQuery=(value:string)=>act(async()=>{
 const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
 setValue.call(field(),value);
 field().dispatchEvent(new Event('input',{bubbles:true}));
});

beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 previousUrl=window.location.href;
 window.history.replaceState(null,'','?flags=browserLinks');
 localStorage.removeItem(recentKey);
 localStorage.removeItem(ROOM_RECENT_KEY);
 bridge.available.mockReset().mockReturnValue(true);
 bridge.open.mockReset().mockResolvedValue('opened');
 universal.rpc.mockReset().mockResolvedValue([]);universal.close.mockReset();onPick.mockClear();client=new QueryClient();
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{
 await act(async()=>root.unmount());host.remove();client.clear();
 window.history.replaceState(null,'',previousUrl);
 localStorage.removeItem(recentKey);localStorage.removeItem(ROOM_RECENT_KEY);
 publishAuth(null);
});

describe('OS-L44 · flagged Lemma bar browser actions',()=>{
 it.each(['money.com','budget.com','https://en.wikipedia.org/wiki/$'])('opens the valid address %s with Go even when it contains financial words',async query=>{
  window.history.replaceState(null,'','?flags=universalSearch,browserLinks');
  const url=new URL(query.startsWith('https:')?query:'https://'+query);
  await render(query);
  expect(options()[0].textContent).toContain('Go to '+url.host);
  expect(field().getAttribute('enterkeyhint')).toBe('go');
  await press('Enter');
  expect(bridge.open).toHaveBeenCalledExactlyOnceWith(url.href);
  expect(universal.rpc).toHaveBeenCalledWith(url.hostname,expect.anything());
 });
 it('keeps the URL intent first, uses Go, and supports Alt+Enter through the normal browser',async()=>{
  window.history.replaceState(null,'','?flags=universalSearch,browserLinks');
  await render('arxiv.org');
  expect(options()[0].textContent).toContain('Go to arxiv.org');
  expect(field().getAttribute('enterkeyhint')).toBe('go');
  await act(async()=>field().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',altKey:true,bubbles:true,cancelable:true})));
  expect(bridge.open).toHaveBeenCalledExactlyOnceWith('https://arxiv.org/');
 });
 it('puts an answer first, keeps Ask last, and Ctrl+Enter opens only the encoded query',async()=>{
  window.history.replaceState(null,'','?flags=universalSearch,browserLinks');
  await render('12% of 4,850');
  expect(options()[0].textContent).toContain('582');
  expect(options().at(-1)?.textContent).toContain('Ask');
  expect(field().getAttribute('enterkeyhint')).toBe('search');
  await act(async()=>field().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(bridge.open).toHaveBeenCalledExactlyOnceWith('https://www.google.com/search?q=12%25%20of%204%2C850');
 });
 it('uses a website tab when the phone bridge is absent',async()=>{
  window.history.replaceState(null,'','?flags=universalSearch');bridge.available.mockReturnValue(false);
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render('arxiv.org');await press('Enter');
  expect(opened).toHaveBeenCalledWith('https://arxiv.org/','_blank','noopener,noreferrer');
  expect(bridge.open).not.toHaveBeenCalled();opened.mockRestore();
 });
 it('closes on the first Escape and preserves a snapshot for Back when opening an indexed item',async()=>{
  window.history.replaceState(null,'','?flags=universalSearch');
  universal.rpc.mockResolvedValue([{kind:'project',ref_id:'orchid',title:'Orchid notes',snippet:'Notes',url:'/p/orchid',host:null,updated_at:'2026-12-01T00:00:00Z',score:.9}]);
  await render('orchid');
  const result=options().find(row=>row.textContent?.includes('Orchid notes'))!;
  expect(result).toBeDefined();await act(async()=>result.click());
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({title:'Orchid notes'}),expect.objectContaining({query:'orchid',universal:{scope:'all',expanded:[]}}));
  await press('Escape');expect(universal.close).toHaveBeenCalledOnce();expect(field().value).toBe('orchid');
 });
});

describe('OS-L39 · Search Go to',()=>{
 it.each([
  [' https://ArXiv.ORG/abs/2412.00000?format=pdf#page=2 ','Go to arxiv.org','https://arxiv.org/abs/2412.00000?format=pdf#page=2'],
  ['http://arxiv.org:8080','Go to arxiv.org:8080','http://arxiv.org:8080/'],
 ])('opens the HTTP(S) address %s on click without recording a study destination',async(query,title,url)=>{
  await render(query);
  expect(options().map(option=>option.textContent)).toEqual([title]);
  expect(field().getAttribute('aria-activedescendant')).toBe(options()[0].id);
  expect(host.querySelector('[role="status"]')?.textContent).toBe('1 result');
  await act(async()=>browserRow()!.click());
  expect(bridge.open).toHaveBeenCalledExactlyOnceWith(url);
  expect(onPick).not.toHaveBeenCalled();
  expect(localStorage.getItem(recentKey)).toBeNull();
  expect(localStorage.getItem(ROOM_RECENT_KEY)).toBeNull();
 });

 it('puts a bare host first and opens it over HTTPS with Enter',async()=>{
  await render('reading list');
  await typeQuery('arxiv.org');
  const [first,second]=options();
  expect(first.textContent).toBe('Go to arxiv.org');
  expect(second.textContent).toContain('arxiv.org reading list');
  expect(field().getAttribute('aria-activedescendant')).toBe(first.id);
  await press('ArrowDown');
  expect(field().getAttribute('aria-activedescendant')).toBe(second.id);
  await press('ArrowUp');
  expect(first.getAttribute('aria-selected')).toBe('true');
  await press('Enter');
  expect(bridge.open).toHaveBeenCalledExactlyOnceWith('https://arxiv.org/');
  expect(onPick).not.toHaveBeenCalled();
  await typeQuery('reading list');
  expect(browserRow()).toBeUndefined();
  expect(field().getAttribute('aria-activedescendant')).toBe(options()[0].id);
 });

 it('restores the selected study result by identity with a browser row above it',async()=>{
  await render('arxiv.org','path:reading-list');
  expect(field().getAttribute('aria-activedescendant')).toBe(options()[1].id);
  await press('Enter');
  expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({to:'/p/reading-list'}),
   {query:'arxiv.org',activeId:'path:reading-list',expanded:[]});
  expect(bridge.open).not.toHaveBeenCalled();
 });

 it.each(['reading list','3.14','javascript:alert(1)'])('shows no browser row for %s',async query=>{
  await render(query);
  expect(browserRow()).toBeUndefined();
  expect(bridge.open).not.toHaveBeenCalled();
 });

 it('keeps study results when the adapter is absent',async()=>{
  bridge.available.mockReturnValue(false);
  await render('arxiv.org');
  expect(options()).toHaveLength(1);
  expect(options()[0].textContent).toContain('arxiv.org reading list');
  expect(bridge.open).not.toHaveBeenCalled();
 });

 it('does not use the adapter with browser links disabled',async()=>{
  window.history.replaceState(null,'','?flags=-browserLinks');
  await render('arxiv.org');
  expect(browserRow()).toBeUndefined();
  expect(bridge.available).not.toHaveBeenCalled();
 });

 it('shows the browser row in Search Money and keeps study results out',async()=>{
  await render('arxiv.org',null,true);
  expect(options().map(option=>option.textContent)).toEqual(['Go to arxiv.org']);
 });

 it('shows a browser failure in the sheet and lets the user retry',async()=>{
  bridge.open.mockResolvedValueOnce('failed');
  await render('arxiv.org');
  await press('Enter');
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Couldn’t open Lemma’s browser');
  expect(field().value).toBe('arxiv.org');
  await press('Enter');
  expect(bridge.open).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="alert"]')).toBeNull();
 });

 it('clears a private browser query and fences its old action when the session changes',async()=>{
  window.history.replaceState(null,'','?demo=0&flags=browserLinks');
  publishAuth({id:'owner-a'});
  await render('https://arxiv.org/owner-a-private-reading');
  const oldOption=browserRow()!;
  await act(async()=>{
   publishAuth({id:'owner-b'});
   // The previous result can remain connected until React commits the new session.
   expect(oldOption.isConnected).toBe(true);
   oldOption.click();
  });
  expect(bridge.open).not.toHaveBeenCalled();
  expect(field().value).toBe('');
  expect(browserRow()).toBeUndefined();
 });
});
