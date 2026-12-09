import React,{act,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {createRoot,type Root} from 'react-dom/client';
import {Link,MemoryRouter,useLocation,useNavigate} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {LifeWorkspaceLink} from '../../../src/features/life/links';
import {platformPort} from '../../../src/platform/port';

const browser=vi.hoisted(()=>({enabled:true,available:true,dock:false,v8:false,popOut:false,
 miniEnabled:false,peekAvailable:true,peek:vi.fn(),
 newTabAvailable:false,open:vi.fn(),openNewTab:vi.fn(),toast:vi.fn()}));
vi.mock('../../../src/flags',()=>({isFlagOn:(flag:string)=>flag==='browserLinks'?browser.enabled
 :flag==='miniBrowser'?browser.miniEnabled
 :flag==='v8Look'?browser.v8||browser.dock:flag==='popOut'?browser.popOut:browser.dock&&['v7Shell','osNav'].includes(flag)}));
vi.mock('../../../src/platform/browser',()=>({browserAvailable:()=>browser.available,browserLastTabAvailable:()=>browser.available,openBrowser:browser.open,
 browserNewTabAvailable:()=>browser.newTabAvailable,openBrowserNewTab:browser.openNewTab}));
vi.mock('../../../src/features/mini/browser',()=>({miniBrowserAvailable:()=>browser.peekAvailable,openMiniBrowser:browser.peek}));
vi.mock('../../../src/features/mini/MiniBrowserPrompt',()=>({MiniBrowserPrompt:()=>null}));
vi.mock('../../../src/ui/Toast',()=>({clearToasts:vi.fn(),toast:browser.toast}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:{projects:[],due:0,pendingProposals:0}}),useSettings:()=>({data:undefined})}));
vi.mock('../../../src/app/surfaceBeta',async importOriginal=>({...await importOriginal<typeof import('../../../src/app/surfaceBeta')>(),useSurfaceBeta:()=>false}));
vi.mock('../../../src/app/BootReady',()=>({default:()=>null}));
vi.mock('../../../src/app/OfflineBanner',()=>({default:()=>null}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null}),useFocusChangeListener:()=>{},useNow:()=>Date.now()}));
vi.mock('../../../src/app/v7/subjectColours',()=>({useSubjectColours:()=>''}));
vi.mock('../../../src/app/v7/useMinWidth',()=>({useMinWidth:()=>false}));
vi.mock('../../../src/app/v7/useRoutePresentation',()=>({useRoutePresentation:()=>({motion:false,alternate:false,travel:'none'})}));
vi.mock('../../../src/app/v7/useRouteLinkFocus',()=>({useRouteLinkFocus:()=>({announcement:{current:null},remember:()=>null,prepareKeyboardNavigation:()=>{}})}));
vi.mock('../../../src/app/v7/routeIntent',()=>({useRouteIntent:()=>({warm:()=>{},warmLink:()=>{}})}));
vi.mock('../../../src/app/v7/signatureTransition',()=>({useActiveRouteSignature:()=>null}));
vi.mock('../../../src/ui/v7/grounds',()=>({useRouteGround:()=>{}}));
vi.mock('../../../src/ui/v7/useHapticsSetting',()=>({useHapticsSetting:()=>{}}));
vi.mock('../../../src/features/home/v7/useLifeWorkspaceDeviceCommands',()=>({useLifeWorkspaceDeviceCommands:()=>{}}));
import V7Shell from '../../../src/app/v7/V7Shell';

let host:HTMLDivElement,portal:HTMLDivElement,root:Root,cache:QueryClient,handled:boolean|undefined,previousUrl:string;
function suppressNavigation(event:Event){
 handled=event.defaultPrevented;
 event.preventDefault();
}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 previousUrl=window.location.href;
 browser.enabled=true;browser.available=true;browser.dock=false;browser.v8=false;browser.popOut=false;
 browser.miniEnabled=false;browser.peekAvailable=true;browser.peek.mockReset().mockResolvedValue('opened');
 browser.open.mockReset().mockResolvedValue('opened');browser.toast.mockReset();
 browser.newTabAvailable=false;browser.openNewTab.mockReset();
 cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
 host=document.createElement('div');portal=document.createElement('div');document.body.append(host,portal);root=createRoot(host);
 document.addEventListener('click',suppressNavigation);
});
afterEach(async()=>{
 await act(async()=>root.unmount());
 cache.clear();
 document.removeEventListener('click',suppressNavigation);
 host.remove();portal.remove();
 window.history.replaceState(null,'',previousUrl);
 publishAuth(null);
 vi.restoreAllMocks();
 vi.unstubAllGlobals();
});
async function render(children:ReactNode,path='/fixture'){
 await act(async()=>root.render(<QueryClientProvider client={cache}>
  <MemoryRouter initialEntries={[path]}><V7Shell immersive={!browser.dock} capture={false}>{children}</V7Shell></MemoryRouter>
 </QueryClientProvider>));
}
async function click(target:Element,options:MouseEventInit={}){
 handled=undefined;
 await act(async()=>target.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0,...options})));
}
function CurrentRoute(){return <output data-route="">{useLocation().pathname}</output>;}

describe('OS-L51 native Browser dock launch',()=>{
 it('removes an unsupported New tab after navigation without stale feedback',async()=>{
  browser.dock=true;
  browser.newTabAvailable=true;
  let respond!:(result:'unsupported')=>void;
  browser.openNewTab.mockImplementationOnce(()=>new Promise(resolve=>{respond=resolve;}));
  await render(<><Link to="/review" data-study>Study</Link><CurrentRoute/></>);
  const menu=()=>host.querySelector('button[aria-label="Browser shortcuts"]')!;
  const choices=()=>Array.from(document.body.querySelectorAll('[role="menuitem"]'));
  await click(menu());
  const newTab=choices().find(item=>item.textContent==='New tab');
  expect(newTab).toBeDefined();
  await click(newTab!);
  expect(browser.openNewTab).toHaveBeenCalledExactlyOnceWith();
  await click(host.querySelector('[data-study]')!);
  expect(host.querySelector('[data-route]')?.textContent).toBe('/review');

  await act(async()=>respond('unsupported'));
  await click(menu());
  expect(choices().map(item=>item.textContent)).toEqual(['Last tab']);
  expect(browser.open).not.toHaveBeenCalled();
  expect(browser.toast).not.toHaveBeenCalled();
 });

 it.each(['unsupported','failed'] as const)('discards a delayed %s reply when Back revisits the launch entry',async result=>{
  browser.dock=true;
  let respond!:(outcome:'unsupported'|'failed')=>void;
  browser.open.mockImplementationOnce(()=>new Promise<'unsupported'|'failed'>(resolve=>{respond=resolve;}));
  function HistoryLinks(){
   const navigate=useNavigate();
   return <><Link to="/review" data-study>Study</Link><button type="button" data-back onClick={()=>{void navigate(-1);}}>Back</button><CurrentRoute/></>;
  }
  await render(<HistoryLinks/>);
  const browserLink=()=>host.querySelector('nav[aria-label="Main navigation"] a[href="/browser"]')!;
  await click(browserLink());
  expect(browser.open).toHaveBeenCalledExactlyOnceWith();
  await click(host.querySelector('[data-study]')!);
  expect(host.querySelector('[data-route]')?.textContent).toBe('/review');
  await click(host.querySelector('[data-back]')!);
  expect(host.querySelector('[data-route]')?.textContent).toBe('/fixture');

  await act(async()=>respond(result));
  expect(host.querySelector('[data-route]')?.textContent).toBe('/fixture');
  expect(browser.toast).not.toHaveBeenCalled();
  await click(browserLink());
  expect(browser.open).toHaveBeenCalledTimes(2);
 });
});

describe('OS-L39 workspace browser links',()=>{
 it.each(['https://arxiv.org/abs/1234.5678?view=full#page=2','http://example.org/paper','//example.org/paper'])('opens the external link %s once through Lemma’s browser',async href=>{
  await render(<a href={href} target="_blank"><span>Read paper</span></a>);
  await click(host.querySelector('a span')!);
  expect(handled).toBe(true);
  expect(browser.open).toHaveBeenCalledExactlyOnceWith(new URL(href,document.baseURI).href);
  expect(browser.toast).not.toHaveBeenCalled();
 });

 it('handles external links in a shell-owned portal',async()=>{
  await render(createPortal(<a href="https://arxiv.org"><span>Portal paper</span></a>,portal));
  expect(host.contains(portal.querySelector('a'))).toBe(false);
  await click(portal.querySelector('span')!);
  expect(handled).toBe(true);
  expect(browser.open).toHaveBeenCalledExactlyOnceWith('https://arxiv.org/');
 });

 it('opens a rich-text link inside a card link before the outer router link handles it',async()=>{
  await render(<><Link to="/cards/1"><span dangerouslySetInnerHTML={{__html:'<a href="https://arxiv.org">Paper</a>'}}/></Link><CurrentRoute/></>);
  await click(host.querySelector('a a')!);
  expect(browser.open).toHaveBeenCalledExactlyOnceWith('https://arxiv.org/');
  expect(host.querySelector('[data-route]')?.textContent).toBe('/fixture');
  expect(handled).toBe(true);
 });

 it.each(['/lemma/#/cards','#/review',window.location.origin+'/lemma/#/settings'])('preserves same-origin navigation for %s',async href=>{
  await render(<a href={href}>Internal</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it.each(['altKey','ctrlKey','metaKey','shiftKey'] as const)('preserves %s clicks',async modifier=>{
  await render(<a href="https://arxiv.org">Paper</a>);
  await click(host.querySelector('a')!,{[modifier]:true});
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it.each([1,2])('leaves mouse button %s alone',async button=>{
  await render(<a href="https://arxiv.org">Paper</a>);
  await click(host.querySelector('a')!,{button});
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it.each(['','paper.pdf'])('preserves download links with download=%j',async download=>{
  await render(<a href="https://arxiv.org/paper.pdf" download={download}>Download</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it('preserves ordinary navigation while the flag is off',async()=>{
  browser.enabled=false;
  await render(<a href="https://arxiv.org">Paper</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it('preserves ordinary navigation when the adapter is unavailable',async()=>{
  browser.available=false;
  await render(<a href="https://arxiv.org">Paper</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it('respects a click already handled by its control',async()=>{
  await render(<a href="https://arxiv.org" onClick={event=>event.preventDefault()}>Paper</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(true);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it.each(['mailto:reader@example.org','tel:12345','blob:https://example.org/fixture','https://[invalid'])('does not intercept %s',async href=>{
  await render(<a href={href}>Other destination</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it('leaves non-link controls alone',async()=>{
  const action=vi.fn();
  await render(<button onClick={action}>Action</button>);
  await click(host.querySelector('button')!);
  expect(action).toHaveBeenCalledTimes(1);
  expect(browser.open).not.toHaveBeenCalled();
  expect(handled).toBe(false);
 });

 it.each(['','_blank'])('falls back to ordinary navigation when the native host refuses target=%j',async target=>{
  browser.open.mockResolvedValueOnce('unsupported');
  const originalClick=vi.fn(),fallbackClick=vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){
   fallbackClick({href:this.href,target:this.target,rel:this.rel,referrerpolicy:this.getAttribute('referrerpolicy'),attached:document.body.contains(this)});
  });
  await render(<a href="https://arxiv.org/paper" target={target} rel="noopener noreferrer" referrerPolicy="no-referrer" onClick={originalClick}>Paper</a>);
  await click(host.querySelector('a')!);
  expect(browser.open).toHaveBeenCalledExactlyOnceWith('https://arxiv.org/paper');
  expect(fallbackClick).toHaveBeenCalledExactlyOnceWith({href:'https://arxiv.org/paper',target,rel:'noopener noreferrer',referrerpolicy:'no-referrer',attached:true});
  expect(originalClick).toHaveBeenCalledTimes(1);
  expect(document.querySelectorAll('a')).toHaveLength(1);
  expect(handled).toBe(true);
  expect(browser.toast).not.toHaveBeenCalled();
 });

 it('reports a failed native open and lets the user retry the same link',async()=>{
  browser.open.mockResolvedValueOnce('failed');
  const fallback=vi.spyOn(HTMLAnchorElement.prototype,'click');
  await render(<a href="https://arxiv.org">Paper</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(true);
  expect(browser.toast).toHaveBeenCalledWith('Could not open Lemma’s browser. Try again.',{tone:'danger'});
  await click(host.querySelector('a')!);
  expect(browser.open).toHaveBeenCalledTimes(2);
  expect(browser.toast).toHaveBeenCalledTimes(1);
  expect(fallback).not.toHaveBeenCalled();
 });

 it.each([['unsupported','owner-b'],['failed','owner-a']] as const)('discards a delayed %s response when the shell belongs to an earlier session of %s',async(result,owner)=>{
  window.history.replaceState(null,'','?demo=0');
  publishAuth({id:'owner-a'});
  let respond!:(result:'unsupported'|'failed')=>void;
  browser.open.mockImplementationOnce(()=>new Promise<'unsupported'|'failed'>(resolve=>{respond=resolve;}));
  const fallback=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  const url='https://arxiv.org/owner-a-private-reading';
  await render(<a href={url}>Open Owner A’s reading</a>);
  const oldLink=host.querySelector('a')!;
  await click(oldLink);
  expect(browser.open).toHaveBeenCalledExactlyOnceWith(url);

  await act(async()=>{publishAuth(null);publishAuth({id:owner});});
  // The auth publication may arrive before the old route DOM is replaced.
  expect(host.contains(oldLink)).toBe(true);
  await act(async()=>respond(result));
  expect(fallback).not.toHaveBeenCalled();
  expect(browser.toast).not.toHaveBeenCalled();
  await click(oldLink);
  expect(handled).toBe(true);
  expect(browser.open).toHaveBeenCalledTimes(1);
 });
});

describe('OS-L48 workspace mini-browser links',()=>{
 beforeEach(()=>{browser.miniEnabled=true;});
 it.each([
  ['Today','/','other'],['notes','/notes','other'],['cards','/cards/1','other'],['sources','/p/analysis','other'],
  ['Tutor','/p/analysis/cp/CP1/tutor','tutor'],['Reader','/read/book','reader'],['Money','/money/wishlist','money'],
 ])('routes %s links through the mini browser with the correct source',async(label,path,from)=>{
  await render(<a href="https://example.org/reference">{label}</a>,path);
  await click(host.querySelector('a')!);
  expect(handled).toBe(true);
  expect(browser.peek).toHaveBeenCalledExactlyOnceWith({url:'https://example.org/reference',from});
  expect(browser.open).not.toHaveBeenCalled();
 });
 it('uses a marked source inside a shell-owned portal',async()=>{
  await render(createPortal(<section data-mini-browser-from="reader"><a href="https://doi.org/10.1000/example">Reference</a></section>,portal));
  await click(portal.querySelector('a')!);
  expect(browser.peek).toHaveBeenCalledExactlyOnceWith({url:'https://doi.org/10.1000/example',from:'reader'});
 });
 it('works independently of browserLinks and retains the legacy-native fallback seam',async()=>{
  browser.enabled=false;browser.peekAvailable=false;
  await render(<a href="https://example.org">Read</a>);
  await click(host.querySelector('a')!);
  expect(browser.peek).toHaveBeenCalledExactlyOnceWith({url:'https://example.org/',from:'other'});
 });
 it('supports a peek-only host without a legacy browserOpen',async()=>{
  browser.available=false;
  await render(<a href="https://example.org">Read</a>);
  await click(host.querySelector('a')!);
  expect(browser.peek).toHaveBeenCalledTimes(1);
 });
 it('keeps a cancelled browser choice on the current page without a fallback',async()=>{
  browser.peek.mockResolvedValueOnce('cancelled');
  const fallback=vi.spyOn(HTMLAnchorElement.prototype,'click');
  await render(<a href="https://example.org">Read</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(true);
  expect(browser.peek).toHaveBeenCalledExactlyOnceWith({url:'https://example.org/',from:'other'});
  expect(browser.open).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
  expect(browser.toast).not.toHaveBeenCalled();
 });
 it.each(['altKey','ctrlKey','metaKey','shiftKey'] as const)('preserves mini-browser %s navigation',async modifier=>{
  await render(<a href="https://example.org">Read</a>);
  await click(host.querySelector('a')!,{[modifier]:true});
  expect(handled).toBe(false);expect(browser.peek).not.toHaveBeenCalled();
 });
 it.each(['/lemma/#/cards','mailto:reader@example.org','javascript:void(0)'])('does not capture mini-browser non-external target %s',async href=>{
  await render(<a href={href}>Read</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);expect(browser.peek).not.toHaveBeenCalled();
 });
 it('retains current web navigation without either native capability',async()=>{
  browser.available=false;browser.peekAvailable=false;
  await render(<a href="https://example.org">Read</a>);
  await click(host.querySelector('a')!);
  expect(handled).toBe(false);expect(browser.peek).not.toHaveBeenCalled();
 });
 it('falls back once with the original attributes after an unsupported mini/native adapter',async()=>{
  browser.peek.mockResolvedValueOnce('unsupported');
  const fallback=vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){fallback(this.href,this.target,this.rel,this.getAttribute('referrerpolicy'));});
  await render(<a href="https://example.org" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Read</a>);
  await click(host.querySelector('a')!);
  expect(fallback).toHaveBeenCalledExactlyOnceWith('https://example.org/','_blank','noopener noreferrer','no-referrer');
  expect(browser.toast).not.toHaveBeenCalled();
 });
 it('does not bypass native refusal or dispatch duplicate opens inside router cards',async()=>{
  browser.peek.mockResolvedValueOnce('failed');
  const fallback=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  await render(<><Link to="/cards/1"><span dangerouslySetInnerHTML={{__html:'<a href="https://example.org">Paper</a>'}}/></Link><CurrentRoute/></>);
  await click(host.querySelector('a a')!);
  expect(browser.peek).toHaveBeenCalledTimes(1);expect(fallback).not.toHaveBeenCalled();
  expect(host.querySelector('[data-route]')?.textContent).toBe('/fixture');
  expect(browser.toast).toHaveBeenCalledTimes(1);
 });
 it('drops an asynchronous fallback after sign-out',async()=>{
  window.history.replaceState(null,'','?demo=0');publishAuth({id:'owner-a'});
  let resolve!:(value:'unsupported')=>void;
  browser.peek.mockImplementationOnce(()=>new Promise<'unsupported'>(done=>{resolve=done;}));
  const fallback=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  await render(<a href="https://example.org/private">Read</a>);
  await click(host.querySelector('a')!);
  await act(async()=>{publishAuth(null);resolve('unsupported');});
  expect(fallback).not.toHaveBeenCalled();expect(browser.toast).not.toHaveBeenCalled();
 });
});

describe('OS-L51 Watch Claude dock shortcut',()=>{
 it.each([true,false])('discards delayed Watch verification after navigation, still active: %s',async stillActive=>{
  browser.dock=true;
  window.history.replaceState(null,'','?demo=0');
  publishAuth({id:'owner-a'});
  vi.spyOn(platformPort.life,'supports').mockImplementation(method=>method==='browserSessions');
  const session={id:'active-session',kind:'watch',state:'active',task:'Reading',endsAt:new Date(Date.now()+60_000).toISOString()} as const;
  const read=vi.spyOn(platformPort.life,'browserSessions').mockResolvedValue({ok:true,sessions:[session]});
  await render(<><Link to="/review" data-study>Study</Link><CurrentRoute/></>);
  await act(async()=>new Promise<void>(resolve=>setTimeout(resolve,0)));
  await click(host.querySelector('button[aria-label="Browser shortcuts"]')!);
  const watch=[...document.body.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Watch Claude')!;
  expect(watch).toBeTruthy();
  let respond!:(response:Awaited<ReturnType<typeof platformPort.life.browserSessions>>)=>void;
  read.mockImplementationOnce(()=>new Promise(resolve=>{respond=resolve;}));
  await click(watch);
  expect(browser.open).not.toHaveBeenCalled();
  await click(host.querySelector('[data-study]')!);
  expect(host.querySelector('[data-route]')?.textContent).toBe('/review');
  await act(async()=>respond({ok:true,sessions:stillActive?[session]:[]}));
  expect(browser.open).not.toHaveBeenCalled();
  expect(browser.toast).not.toHaveBeenCalled();
 });

 it.each([true,false])('rechecks the live native session before opening, still active: %s',async stillActive=>{
  browser.dock=true;
  window.history.replaceState(null,'','?demo=0');
  publishAuth({id:'owner-a'});
  vi.spyOn(platformPort.life,'supports').mockImplementation(method=>method==='browserSessions');
  const session={id:'active-session',kind:'watch',state:'active',task:'Reading',endsAt:new Date(Date.now()+60_000).toISOString()} as const;
  const read=vi.spyOn(platformPort.life,'browserSessions').mockResolvedValue({ok:true,sessions:[session]});
  await render(<CurrentRoute/>);
  await act(async()=>new Promise<void>(resolve=>setTimeout(resolve,0)));
  await click(host.querySelector('button[aria-label="Browser shortcuts"]')!);
  const watch=()=>[...document.body.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent==='Watch Claude');
  expect(watch()).toBeTruthy();
  if(!stillActive)read.mockResolvedValue({ok:true,sessions:[{...session,endsAt:'2000-01-01T00:00:00.000Z'}]});
  await click(watch()!);
  expect(read.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect(host.querySelector('[data-route]')?.textContent).toBe('/fixture');
  if(stillActive)expect(browser.open).toHaveBeenCalledExactlyOnceWith();
  else {
   expect(browser.open).not.toHaveBeenCalled();
   expect(browser.toast).toHaveBeenCalledExactlyOnceWith('No Claude session is active.');
  }
 });
});

describe('OS-L57 Life workspace links', () => {
 it('shows the canonical host and waits for confirmation before the shell opens the link', async () => {
  browser.v8 = true;
  await render(<LifeWorkspaceLink url="https://bücher.de:8443/reading?source=mail#chapter">Open course notes</LifeWorkspaceLink>);
  const trigger = host.querySelector('[aria-haspopup="dialog"]')!;
  expect(trigger.querySelector('bdi')?.textContent).toBe('xn--bcher-kva.de:8443');
  expect(host.querySelector('a[href]')).toBeNull();
  await click(trigger);
  const guard = document.querySelector<HTMLDialogElement>('dialog[open]')!;
  expect(guard.querySelector('h2')?.textContent).toBe('Open external link');
  expect(guard.querySelector('bdi')?.textContent).toBe('xn--bcher-kva.de:8443');
  expect(browser.open).not.toHaveBeenCalled();
  await click(Array.from(guard.querySelectorAll('button')).find(button => button.textContent === 'Open link')!);
  expect(browser.open).toHaveBeenCalledExactlyOnceWith('https://xn--bcher-kva.de:8443/reading?source=mail#chapter');
  expect(document.querySelector('dialog[open]')).toBeNull();
 });

 it('opens a confirmed Life link in the mini browser when both beta flags are on', async () => {
  browser.v8 = true;
  browser.miniEnabled = true;
  const url = 'https://reader.invalid/notes';
  await render(<LifeWorkspaceLink url={url}>Course notes</LifeWorkspaceLink>, '/life/mail');
  await click(host.querySelector('[aria-haspopup="dialog"]')!);
  const guard = document.querySelector<HTMLDialogElement>('dialog[open]')!;
  expect(guard.querySelector('bdi')?.textContent).toBe('reader.invalid');
  expect(browser.peek).not.toHaveBeenCalled();
  await click(Array.from(guard.querySelectorAll('button')).find(button => button.textContent === 'Open link')!);
  expect(browser.peek).toHaveBeenCalledExactlyOnceWith({url, from:'other'});
  expect(browser.open).not.toHaveBeenCalled();
  expect(document.querySelector('dialog[open]')).toBeNull();
 });

 it('cancels confirmation without opening and returns focus to the source', async () => {
  browser.v8 = true;
  await render(<LifeWorkspaceLink url="https://reader.invalid/notes">Course notes</LifeWorkspaceLink>);
  const trigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!;
  trigger.focus();
  await click(trigger);
  const guard = document.querySelector<HTMLDialogElement>('dialog[open]')!;
  await click(Array.from(guard.querySelectorAll('button')).find(button => button.textContent === 'Cancel')!);
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(browser.open).not.toHaveBeenCalled();
 });

 it.each(['javascript:alert(1)', 'data:text/html,<h1>Unsafe</h1>', '//reader.invalid/', 'https:/reader.invalid',
  'https://trusted.invalid@reader.invalid/', 'https://@reader.invalid/', 'https://trusted.invalid\\reader.invalid',
  'https://reader.in\nvalid/', 'https://[reader.invalid'])('renders rejected destination %j as text', async url => {
  browser.v8 = true;
  await render(<LifeWorkspaceLink url={url}>Course notes</LifeWorkspaceLink>);
  expect(host.textContent).toContain('Course notes');
  expect(host.querySelector('.life-workspace-link')).toBeNull();
  expect(host.querySelector('a[href]')).toBeNull();
  expect(browser.open).not.toHaveBeenCalled();
 });

 it('retains the ordinary external target when the workspace adapter is unavailable', async () => {
  browser.v8 = true;
  browser.available = false;
  const anchors: {href: string; target: string; rel: string; handled: boolean}[] = [];
  // The harness records whether the shell handled the click before it blocks navigation.
  function record(event: Event) {
   const link = event.target;
   if (link instanceof HTMLAnchorElement) anchors.push({href: link.href, target: link.target, rel: link.rel, handled: handled === true});
  }
  document.addEventListener('click', record);
  try {
   await render(<LifeWorkspaceLink url="https://reader.invalid/notes">Course notes</LifeWorkspaceLink>);
   await click(host.querySelector('[aria-haspopup="dialog"]')!);
   await click(Array.from(document.querySelectorAll('dialog[open] button')).find(button => button.textContent === 'Open link')!);
   expect(anchors).toEqual([{href: 'https://reader.invalid/notes', target: '_blank', rel: 'noopener noreferrer', handled: false}]);
   expect(browser.open).not.toHaveBeenCalled();
  } finally {
   document.removeEventListener('click', record);
  }
 });

 it('preserves direct workspace anchor behavior with the v8 look off', async () => {
  await render(<LifeWorkspaceLink url="https://reader.invalid/notes">Course notes</LifeWorkspaceLink>);
  const link = host.querySelector('a[href]')!;
  expect(link.textContent).toBe('Course notes');
  expect(link.getAttribute('rel')).toBe('noreferrer');
  await click(link);
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(browser.open).toHaveBeenCalledExactlyOnceWith('https://reader.invalid/notes');
 });
});

describe('OS-L49 workspace Open beside',()=>{
 it.each([false,true])('opens a desktop window only with popOut=%s',async enabled=>{
  browser.popOut=enabled;browser.miniEnabled=true;browser.peekAvailable=false;browser.available=false;
  const frame=document.body.appendChild(document.createElement('iframe'));
  const child=frame.contentWindow!;
  const navigate=vi.fn();
  child.document.addEventListener('click',event=>{navigate((event.target as HTMLAnchorElement).href);event.preventDefault();});
  const open=vi.spyOn(window,'open').mockReturnValue(child);
  try{
   await render(<a href="https://example.test/reading" target="_blank"><span>External reading</span></a>);
   await click(host.querySelector('a span')!);
   expect(handled).toBe(enabled);
   expect(open).toHaveBeenCalledTimes(Number(enabled));
   if(enabled)expect(navigate).toHaveBeenCalledExactlyOnceWith('https://example.test/reading');
   expect(browser.peek).not.toHaveBeenCalled();
  }finally{frame.remove();}
 });

 it('opens Android links in the mini browser when both Beta flags are on',async()=>{
  browser.miniEnabled=true;browser.popOut=true;browser.available=false;
  vi.stubGlobal('Capacitor',{isNativePlatform:()=>true,getPlatform:()=>'android'});
  const open=vi.spyOn(window,'open').mockReturnValue(null);
  await render(<a href="https://example.test/reading"><span>External reading</span></a>,'/read/example');
  await click(host.querySelector('a span')!);
  expect(handled).toBe(true);
  expect(browser.peek).toHaveBeenCalledExactlyOnceWith({url:'https://example.test/reading',from:'reader'});
  expect(open).not.toHaveBeenCalled();
 });
});
