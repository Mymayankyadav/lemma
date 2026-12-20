import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, createRef} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createHashRouter, createMemoryRouter, Link, RouterProvider} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import AppShell from '../../../src/app/AppShell';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import V8Kit from '../../../src/features/kit/V8Kit';
import {Dock, ScrollTabEdges} from '../../../src/ui/v7/Dock';
import {SnackbarProvider, UniversalBarProvider} from '../../../src/ui/v8';
import {bootV8Appearance,syncV8Appearance} from '../../../src/styles/v8Appearance';

vi.mock('../../../src/data/hooks', () => {
  const home = {data: {projects: [], due: 0, pendingProposals: 0}};
  const settings = {data: {ui: {}}};
  const atlas = {data: {concepts: []}};
  return {useHome: () => home, useSettings: () => settings, useAtlas: () => atlas};
});
vi.mock('../../../src/app/v7/focus', () => ({useActiveFocus: () => ({entry: null}), useFocusChangeListener: () => {}}));
vi.mock('../../../src/app/v7/subjectColours', () => ({useSubjectColours: () => 0}));
vi.mock('../../../src/features/home/v7/useLifeWorkspaceDeviceCommands', () => ({useLifeWorkspaceDeviceCommands: () => {}}));
vi.mock('../../../src/ui/v7/useHapticsSetting', () => ({useHapticsSetting: () => {}}));

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState({}, '', '/?demo=1&flags=v7Shell,-v8Look');
  localStorage.clear();
  setSurfaceBeta(false);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient();
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
});

function v8Nodes() {
  return Array.from(document.querySelectorAll('*')).filter(node =>
    Array.from(node.classList).some(name => name.startsWith('v8-')) ||
    Array.from(node.attributes).some(attr => attr.name === 'data-v8' || attr.name.startsWith('data-v8-')));
}

it('adds v8 chrome only while the flag is on without changing destinations', async () => {
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), {
    getClientRects: () => Object.assign([], {item: () => null}),
  }));
  const router = createMemoryRouter([{element: <AppShell/>, children: [
    {path: '/calendar', element: <main id="main-content"><h1>Calendar</h1></main>},
    {path: '/settings', element: <main id="main-content"><h1>Settings</h1></main>},
  ]}], {initialEntries: ['/calendar']});
  const destinations = () => Array.from(host.querySelectorAll('nav[aria-label="Main navigation"] a'), node => node.getAttribute('href'));
  const classes = () => Array.from(host.querySelectorAll('[class]'), node => node.getAttribute('class'));
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async () => vi.dynamicImportSettled());
    expect(v8Nodes()).toEqual([]);
    const before = destinations();
    const beforeClasses = classes();
    expect(before).toEqual(['/', '/projects', '/review', '/calendar', '/insights']);

    history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look');
    await act(async () => {await router.navigate('/settings');});
    expect(document.documentElement.hasAttribute('data-v8')).toBe(true);
    expect(host.querySelector('.v8-shell-dock')).not.toBeNull();
    expect(host.querySelector('.v8-shell-mini-browser-slot')?.children).toHaveLength(0);
    expect(destinations()).toEqual(before);

    history.replaceState({}, '', '/?demo=1&flags=v7Shell,-v8Look');
    await act(async () => {await router.navigate('/calendar');});
    expect(v8Nodes()).toEqual([]);
    expect(destinations()).toEqual(before);
    expect(classes()).toEqual(beforeClasses);
  } finally {
    router.dispose();
  }
});

function rect(left: number, width: number): DOMRect {
  return {left, right: left + width, top: 0, bottom: 48, x: left, y: 0, width, height: 48, toJSON: () => ({left, width})};
}

it('keeps the document appearance when navigating from Settings to the sibling Pad route',async()=>{
  history.replaceState({},'','/?demo=1&flags=v7Shell,v8Look#/settings');
  const router=createHashRouter([
    {element:<AppShell/>,children:[{path:'/settings',element:<main id="main-content"><Link to="/pad">Open saved notes</Link></main>}]},
    {path:'/pad',element:<main id="main-content" className="local-pad-page"><textarea className="local-pad-paper" aria-label="Notes"/></main>},
  ]);
  try{
    await act(async()=>root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async()=>vi.dynamicImportSettled());
    expect(document.documentElement.dataset.v8Ground).toBe('bindery-press');
    await act(async()=>host.querySelector<HTMLAnchorElement>('a[href="#/pad"]')!.click());
    expect(router.state.location.pathname).toBe('/pad');
    expect(host.querySelector('.local-pad-paper')).not.toBeNull();
    expect(document.documentElement.hasAttribute('data-v8')).toBe(true);
    expect(document.documentElement.dataset.v8Ground).toBe('spline-bed');
    expect(document.documentElement.dataset.v7Paper).toBe('plain');
  }finally{router.dispose();}
});

it('initializes a cold Pad entry and removes the document appearance when the flag is off',()=>{
  history.replaceState({},'','/?demo=1&flags=v7Shell,v8Look#/pad/checkpoint');
  localStorage.setItem('lemma.v7.paper','graph');
  bootV8Appearance();
  expect(document.documentElement.hasAttribute('data-v8')).toBe(true);
  expect(document.documentElement.dataset.v8Ground).toBe('spline-bed');
  expect(document.documentElement.dataset.v7Paper).toBe('plain');
  history.replaceState({},'','/?demo=1&flags=v7Shell,-v8Look#/pad/checkpoint');
  syncV8Appearance();
  expect(document.documentElement.hasAttribute('data-v8')).toBe(false);
  expect(document.documentElement.dataset.v8Ground).toBeUndefined();
  expect(document.documentElement.dataset.v7Paper).toBe('graph');
});

it.each([['#//','first-terrace'],['#//[','bindery-press']])('keeps unusual hash-router path %s available to the Not found route',(hash,ground)=>{
  history.replaceState({},'','/?demo=1&flags=v7Shell,v8Look'+hash);
  expect(()=>bootV8Appearance()).not.toThrow();
  expect(document.documentElement.hasAttribute('data-v8')).toBe(true);
  expect(document.documentElement.dataset.v8Ground).toBe(ground);
});

it.each([['A','/calendar'],[null,'/money']] as const)('retains tablet navigation keys below the visual rail breakpoint, stored choice: %s',async(choice,destination)=>{
  vi.stubGlobal('matchMedia',(query:string)=>({matches:Number(query.match(/min-width:\s*(\d+)/)?.[1]??Infinity)<=800,
    media:query,onchange:null,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){},dispatchEvent(){return true;}}));
  // The v8 navigation (v12Look off): the stored choice still picks its destinations. V12 has its own test below.
  history.replaceState({},'','/?demo=1&flags=v7Shell,v8Look,-v12Look');
  setSurfaceBeta(true);
  if(choice)localStorage.setItem('lemma.os-navigation',choice);
  const router=createMemoryRouter([{element:<AppShell/>,children:[
    {path:'/settings',element:<main id="main-content"><h1>Settings</h1></main>},
    {path:'/calendar',element:<main id="main-content"><h1>Calendar</h1></main>},
    {path:'/money',element:<main id="main-content"><h1>Money</h1></main>},
  ]}],{initialEntries:['/settings']});
  try{
    await act(async()=>root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async()=>vi.dynamicImportSettled());
    expect(host.querySelector('nav[aria-label="Main navigation"] a[aria-keyshortcuts="3"]')?.getAttribute('href')).toBe(destination);
    const key=new KeyboardEvent('keydown',{key:'3',bubbles:true,cancelable:true});
    await act(async()=>window.dispatchEvent(key));
    expect(key.defaultPrevented).toBe(true);
    expect(router.state.location.pathname).toBe(destination);
  }finally{router.dispose();vi.unstubAllGlobals();}
});

it.each([['A'],[null]] as const)('V12 · the bottom navigation is Today, Study, Calendar, Life, Progress with keys 1 to 5, stored choice: %s',async choice=>{
  vi.stubGlobal('matchMedia',(query:string)=>({matches:Number(query.match(/min-width:\s*(\d+)/)?.[1]??Infinity)<=800,
    media:query,onchange:null,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){},dispatchEvent(){return true;}}));
  history.replaceState({},'','/?demo=1&flags=v7Shell,v8Look,v12Look');
  setSurfaceBeta(true);
  if(choice)localStorage.setItem('lemma.os-navigation',choice);
  const page=(path:string,name:string)=>({path,element:<main id="main-content"><h1>{name}</h1></main>});
  const router=createMemoryRouter([{element:<AppShell/>,children:[
    page('/money','Money'),page('/calendar','Calendar'),page('/settings','Settings'),page('/study','Study'),page('/review','Review'),
  ]}],{initialEntries:['/money']});
  try{
    await act(async()=>root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async()=>vi.dynamicImportSettled());
    const nav=host.querySelector('nav.v12-nav[aria-label="Main navigation"]')!;
    const links=[...nav.querySelectorAll('a')];
    expect(links.map(link=>[link.getAttribute('aria-keyshortcuts'),link.getAttribute('href')]))
      .toEqual([['1','/'],['2','/study'],['3','/calendar'],['4','/life'],['5','/insights']]);
    // Money belongs to Life: exactly one item is current.
    expect(links.filter(link=>link.getAttribute('aria-current')==='page').map(link=>link.textContent)).toEqual(['Life']);
    const key=new KeyboardEvent('keydown',{key:'3',bubbles:true,cancelable:true});
    await act(async()=>window.dispatchEvent(key));
    expect(key.defaultPrevented).toBe(true);
    expect(router.state.location.pathname).toBe('/calendar');
    // A second tap on Study from Review returns to the registered landing.
    await act(async()=>{await router.navigate('/review');});
    const study=host.querySelector<HTMLAnchorElement>('nav.v12-nav a[aria-keyshortcuts="2"]')!;
    expect(study.getAttribute('aria-current')).toBe('page');
    await act(async()=>study.click());
    expect(router.state.location.pathname).toBe('/study');
    // The Settings stack hides the phone navigation.
    await act(async()=>{await router.navigate('/settings');});
    expect(host.querySelector('nav.v12-nav')).toBeNull();
  }finally{router.dispose();vi.unstubAllGlobals();}
});

it('keeps the selected tab visible and scrolls in both directions and on keyboard focus', async () => {
  const nav = createRef<HTMLElement>();
  const labels = ['Today', 'Paths', 'Review', 'Calendar'];
  let start = 0;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(220);
  await act(async () => root.render(<div>
    <nav ref={row => {
      nav.current = row;
      if (!row) return;
      Object.defineProperty(row, 'scrollLeft', {get: () => start, set: (value: number) => {start = Math.min(80, Math.max(0, value));}});
      row.getBoundingClientRect = () => rect(0, 160);
      Array.from(row.children).forEach((link, index) => {link.getBoundingClientRect = () => rect(index * 60 - start, 60);});
    }} aria-label="Main navigation">
      {labels.map(label => <a key={label} href={'#' + label} aria-current={label === 'Calendar' ? 'page' : undefined}>{label}</a>)}
    </nav>
    <ScrollTabEdges nav={nav} label="main navigation" outside/>
  </div>));

  const back = host.querySelector<HTMLButtonElement>('[aria-label="Scroll main navigation back"]')!;
  const forward = host.querySelector<HTMLButtonElement>('[aria-label="Scroll main navigation forward"]')!;
  expect(back.hidden).toBe(false);
  expect(start).toBe(80);
  expect(forward.getAttribute('aria-disabled')).toBe('true');
  await act(async () => back.click());
  expect(start).toBe(0);
  expect(back.getAttribute('aria-disabled')).toBe('true');
  await act(async () => host.querySelector<HTMLAnchorElement>('a[href="#Review"]')!.focus());
  expect(start).toBe(20);
  expect(forward.getAttribute('aria-disabled')).toBe('false');
  await act(async () => forward.click());
  expect(start).toBe(80);
});

it('installs edge controls on the existing Life page links on direct entry', async () => {
  history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look');
  const router = createMemoryRouter([{element: <AppShell/>, children: [{path: '/life', element:
    <main id="main-content"><nav className="life-data-links" aria-label="Life pages">
      <a href="#/life" aria-current="page">Activity</a><a href="#/life/mail">Mail</a>
    </nav></main>,
  }]}], {initialEntries: ['/life']});
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async () => vi.dynamicImportSettled());
    const row = host.querySelector('nav[aria-label="Life pages"]')!;
    expect(row.hasAttribute('data-v8-scroll-tabs')).toBe(true);
    expect(row.querySelector('a[aria-current="page"]')?.textContent).toBe('Activity');
    expect(Array.from(row.querySelectorAll('button'), button => button.getAttribute('aria-label')))
      .toEqual(['Scroll Life pages back', 'Scroll Life pages forward']);
  } finally {
    router.dispose();
  }
});

it('measures the floating dock and hides only on downward page scroll', async () => {
  const page = document.scrollingElement ?? document.documentElement;
  vi.spyOn(page, 'scrollHeight', 'get').mockReturnValue(2200);
  vi.spyOn(page, 'clientHeight', 'get').mockReturnValue(840);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(64);
  let y = 0;
  const scrollY = Object.getOwnPropertyDescriptor(window, 'scrollY')!;
  Object.defineProperty(window, 'scrollY', {configurable: true, get: () => y});
  try {
    await act(async () => root.render(<Dock navigation v8={{rail: false, routeKey: 'one'}}><button type="button">Capture</button></Dock>));
    const dock = host.querySelector('.v7-pinned-dock')!;
    expect(document.documentElement.style.getPropertyValue('--v8-dock-measure')).toBe('64px');
    expect(dock.hasAttribute('data-v8-dock-hidden')).toBe(false);
    y = 190;
    await act(async () => {window.dispatchEvent(new Event('scroll'));});
    expect(dock.hasAttribute('data-v8-dock-hidden')).toBe(true);
    y = 150;
    await act(async () => {window.dispatchEvent(new Event('scroll'));});
    expect(dock.hasAttribute('data-v8-dock-hidden')).toBe(false);
    y = 240;
    await act(async () => {window.dispatchEvent(new Event('scroll'));});
    await act(async () => {host.querySelector('button')!.focus();});
    expect(dock.hasAttribute('data-v8-dock-hidden')).toBe(false);
    await act(async () => root.render(<Dock navigation v8={{rail: true, routeKey: 'one'}}><button type="button">Capture</button></Dock>));
    expect(document.documentElement.style.getPropertyValue('--v8-dock-measure')).toBe('');
    y = 320;
    await act(async () => {window.dispatchEvent(new Event('scroll'));});
    expect(dock.hasAttribute('data-v8-dock-hidden')).toBe(false);
  } finally {
    Object.defineProperty(window, 'scrollY', scrollY);
  }
});

it('shows accessible controls and routes no-results actions from both kit themes', async () => {
  const open = vi.fn();
  await act(async () => root.render(<UniversalBarProvider onOpen={open}><SnackbarProvider><V8Kit/></SnackbarProvider></UniversalBarProvider>));
  const panels = Array.from(host.querySelectorAll('section[data-v8-theme]'));
  expect(panels.map(node => node.getAttribute('data-v8-theme'))).toEqual(['warm-paper', 'warm-graphite']);
  for (const panel of panels) {
    expect(panel.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('true');
    expect(panel.querySelectorAll('[role="progressbar"]')).toHaveLength(2);
    const buttons = Array.from(panel.querySelectorAll('button'));
    const web = buttons.find(button => button.textContent?.includes('Search the web for'))!;
    const claude = buttons.find(button => button.textContent?.includes('Ask Claude'))!;
    await act(async () => {web.click(); claude.click();});
    expect(open).toHaveBeenCalledWith({kind: 'web', query: 'compactness'}, web);
    expect(open).toHaveBeenCalledWith({kind: 'ask-claude', query: 'compactness'}, claude);
    expect(panel.textContent).not.toMatch(/\b(preview|sample|example|fixture)\b/i);
  }
});

it('uses the live v7 Search sheet when the kit has no external universal-bar opener', async () => {
  history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look');
  const router = createMemoryRouter([{element: <AppShell/>, children: [{path: '/kit', element: <V8Kit/>}]}], {initialEntries: ['/kit']});
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async () => vi.dynamicImportSettled());
    const query = Array.from(host.querySelectorAll('button')).find(button => button.textContent?.includes('Search the web for'))!;
    await act(async () => query.click());
    await act(async () => vi.dynamicImportSettled());
    const sheet = document.querySelector<HTMLDialogElement>('dialog.v7-search-dialog[open]');
    expect(sheet).not.toBeNull();
    expect(sheet?.querySelector<HTMLInputElement>('input[aria-label="Search"]')?.value).toBe('compactness');
  } finally {
    router.dispose();
  }
});

it.each(['/kit/','/Kit'])('provides the full v8 kit context on the matched route %s',async(path)=>{
  history.replaceState({},'','/?demo=1&flags=v7Shell,v8Look');
  const router=createMemoryRouter([{element:<AppShell/>,children:[{path:'/kit',element:<V8Kit/>}]}],{initialEntries:[path]});
  try{
    await act(async()=>root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
    await act(async()=>vi.dynamicImportSettled());
    expect(document.documentElement.hasAttribute('data-v7')).toBe(true);
    expect(host.querySelectorAll('section[data-v8-theme]')).toHaveLength(2);
    await act(async()=>host.querySelector<HTMLButtonElement>('.v8-universal-bar')!.click());
    await act(async()=>vi.dynamicImportSettled());
    expect(document.querySelector('dialog.v7-search-dialog[open]')).not.toBeNull();
  }finally{router.dispose();}
});
