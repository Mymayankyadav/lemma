import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import V7Shell from '../../../src/app/v7/V7Shell';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';

const data=vi.hoisted(()=>({home:{projects:[],due:0},settings:{timeZone:'UTC',ui:{}}}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:data.home}),useSettings:()=>({data:data.settings})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/ui/v7/useHapticsSetting',()=>({useHapticsSetting:()=>{}}));
vi.mock('../../../src/features/home/v7/useLifeWorkspaceDeviceCommands',()=>({useLifeWorkspaceDeviceCommands:()=>{}}));
vi.mock('../../../src/app/OfflineBanner',()=>({default:()=>null}));
vi.mock('../../../src/app/v7/useMinWidth',()=>({useMinWidth:()=>false}));
vi.mock('../../../src/app/v7/subjectColours',()=>({useSubjectColours:()=>0}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null}),useFocusChangeListener:()=>{},useNow:()=>0}));
vi.mock(import('../../../src/app/v7/routeIntent'),async importOriginal=>({
 ...await importOriginal(),
 useRouteIntent:()=>({warm:()=>{},warmLink:()=>{}}),
}));

let host:HTMLDivElement,root:Root,client:QueryClient;
const observations:{elements:Set<Element>;disconnected:boolean}[]=[];
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();sessionStorage.clear();
 history.replaceState({},'','/?demo=1&flags=v7Shell,-v8Look,-osNav');
 setSurfaceBeta(false);
 vi.stubGlobal('innerWidth',390);
 vi.stubGlobal('innerHeight',844);
 observations.length=0;
 vi.stubGlobal('ResizeObserver',class{
  record={elements:new Set<Element>(),disconnected:false};
  constructor(){observations.push(this.record);}
  observe(element:Element){this.record.elements.add(element);}
  unobserve(element:Element){this.record.elements.delete(element);}
  disconnect(){this.record.disconnected=true;}
 });
 const computed=window.getComputedStyle;
 vi.spyOn(window,'getComputedStyle').mockImplementation(element=>{
  if(!element.classList.contains('v7-dock'))return computed(element);
  return {maxWidth:'656px',borderLeftWidth:'1px',borderRightWidth:'1px',
   getPropertyValue:(name:string)=>({'--v7-space-1':'4px','--v7-space-2':'8px','--v7-space-3':'12px'}[name]??'')
  } as CSSStyleDeclaration;
 });
 vi.spyOn(document,'createRange').mockImplementation(()=>{
  let label:Node;
  return {selectNodeContents:(node:Node)=>{label=node;},
   getClientRects:()=>[{width:/Calendar|Progress/.test(label.textContent??'')?53:30}]
  } as unknown as Range;
 });
 host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{
 await act(async()=>root.unmount());client.clear();host.remove();
 setSurfaceBeta(false);vi.restoreAllMocks();vi.unstubAllGlobals();
});

it('BUG2102 · remeasures every destination when Beta adds and removes Library in the mounted classic dock',async()=>{
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter>
  <V7Shell><main/></V7Shell>
 </MemoryRouter></QueryClientProvider>));
 const nav=host.querySelector<HTMLElement>('nav[aria-label="Main navigation"]')!;
 expect(nav.querySelectorAll('a')).toHaveLength(5);
 expect(nav.dataset.labels).toBe('all');

 await act(async()=>setSurfaceBeta(true));
 expect(host.querySelector('nav[aria-label="Main navigation"]')).toBe(nav);
 expect(nav.querySelectorAll('a')).toHaveLength(6);
 expect(nav.dataset.labels).toBe('selected');

 const library=nav.querySelector<HTMLAnchorElement>('a[href="/read"]')!;
 await act(async()=>library.click());
 expect(host.querySelector('nav[aria-label="Main navigation"]')).toBe(nav);
 expect(nav.querySelector('a[aria-current="page"]')).toBe(library);
 expect(nav.dataset.labels).toBe('selected');

 const labelObservers=observations.filter(record=>!record.disconnected&&[...record.elements].some(element=>element.classList.contains('v7-tab-label')));
 expect(labelObservers).toHaveLength(1);
 expect([...labelObservers[0].elements].filter(element=>element.classList.contains('v7-tab-label'))).toHaveLength(6);

 await act(async()=>setSurfaceBeta(false));
 expect(nav.querySelectorAll('a')).toHaveLength(5);
 expect(nav.dataset.labels).toBe('all');
 expect(labelObservers[0].disconnected).toBe(true);
});
