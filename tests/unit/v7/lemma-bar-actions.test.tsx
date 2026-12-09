import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import V7Shell from '../../../src/app/v7/V7Shell';
import MoneyPage from '../../../src/features/money/Page';
import {ToastHost,clearToasts} from '../../../src/ui/Toast';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {setMoneyApiForTests} from '../../../src/data/money/api';
import {getMoneyApi} from '../../../src/data/money';
import {getTaskApi,setTaskApiForTests} from '../../../src/data/tasks';
import {getQuickCaptureApi,setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import {getDeadlineApi} from '../../../src/data/deadlines';
import type {MoneySnapshot} from '../../../src/data/money/contract';

const f=vi.hoisted(()=>({snapshot:undefined as MoneySnapshot|undefined,rpc:vi.fn()}));
vi.mock('../../../src/data/hooks',async original=>({...await original<typeof import('../../../src/data/hooks')>(),
 useHome:()=>({data:{projects:[],due:0,pendingProposals:0}}),useSettings:()=>({data:undefined}),useAtlas:()=>({data:{concepts:[]}}),
}));
vi.mock('../../../src/data/money/queries',async original=>({...await original<typeof import('../../../src/data/money/queries')>(),
 useMoneySnapshot:()=>({data:f.snapshot,isPending:false}),
}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:f.rpc}));
vi.mock('../../../src/ui/v7/useHapticsSetting',()=>({useHapticsSetting:()=>{}}));
vi.mock('../../../src/features/home/v7/useLifeWorkspaceDeviceCommands',()=>({useLifeWorkspaceDeviceCommands:()=>{}}));
vi.mock('../../../src/app/OfflineBanner',()=>({default:()=>null}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null}),useFocusChangeListener:()=>{},useNow:()=>0}));
vi.mock('../../../src/app/v7/useMinWidth',()=>({useMinWidth:()=>true}));

let host:HTMLDivElement,root:Root,client:QueryClient;
const field=()=>host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const buttons=()=>[...host.querySelectorAll<HTMLButtonElement>('button')];
const type=async(value:string)=>act(async()=>{
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),value);
 field().dispatchEvent(new Event('input',{bubbles:true}));
});
async function mount(enabled=true){
 history.replaceState({},'','/?demo=1&flags=v7Shell,money,'+(enabled?'':'-')+'universalSearch');
 await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/money/spend']}>
  <V7Shell capture={false}><MoneyPage/></V7Shell><ToastHost/>
 </MemoryRouter></QueryClientProvider>));
}
async function open(method:'click'|'Control'|'Meta'='click'){
 await act(async()=>{
  if(method==='click')host.querySelector<HTMLButtonElement>('main [data-money-search]')!.click();
  else window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:method==='Control',metaKey:method==='Meta',bubbles:true,cancelable:true}));
  await vi.dynamicImportSettled();
 });
}
beforeEach(async()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=1');
 document.documentElement.dataset.v7='';
 const api=createDemoMoneyApi();setMoneyApiForTests(api);f.snapshot=await api.snapshot();
 f.rpc.mockReset().mockResolvedValue([]);clearToasts();
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
});
afterEach(async()=>{
 await act(async()=>root.unmount());client.clear();host.remove();clearToasts();
 setMoneyApiForTests();setTaskApiForTests(null);setQuickCaptureApiForTests(null);
 delete document.documentElement.dataset.v7;vi.restoreAllMocks();
});

describe('OS-L44 real Spend route entry points',()=>{
 it.each(['click','Control','Meta'] as const)('opens the scoped bar from %s and can clear Money scope',async method=>{
  await mount();await open(method);
  expect(field()).toBeDefined();
  expect(buttons().find(button=>button.textContent==='Money')?.getAttribute('aria-pressed')).toBe('true');
  expect(host.textContent).not.toContain('Search entries');
  await type('current balance');
  expect(host.querySelector('[role="option"][data-group="Money"]')).not.toBeNull();
  expect(f.rpc).not.toHaveBeenCalled();
  await act(async()=>buttons().find(button=>button.textContent==='All')!.click());
  await type('orchid');
  expect(f.rpc).toHaveBeenCalledWith('orchid',expect.anything());
 });
 it.each(['click','Control'] as const)('retains the entries dialog for %s with the flag off',async method=>{
  await mount(false);await open(method);
  expect(field()).toBeNull();
  expect(host.querySelector('dialog[open]')?.textContent).toContain('Search entries');
 });
});

const mutations=[
 {query:'/task Undo from modal',exists:async()=> (await getTaskApi().listTasks({limit:50})).items.some(row=>row.title==='Undo from modal')},
 {query:'/note Undo this capture',exists:async()=> (await getQuickCaptureApi().listOpen()).items.some(row=>row.body==='Undo this capture')},
 {query:'/log ₹250 Modal lunch',exists:async()=> (await getMoneyApi().snapshot()).entries.some(row=>row.merchantText==='Modal lunch'&&row.kind==='expense'&&row.status==='posted')},
 {query:'days until 2030-03-14',exists:async()=> (await getDeadlineApi().listDeadlines({limit:50})).items.some(row=>row.due.kind==='date'&&row.due.date==='2030-03-14')},
];
describe('OS-L44 accessible command Undo',()=>{
 it.each(mutations)('closes the modal and reverses $query using the visible Undo button',async({query,exists})=>{
  await mount();await open();await type(query);
  expect(await exists()).toBe(false);
  const command=host.querySelector<HTMLButtonElement>('[role="option"]')!;
  expect(command.textContent).toContain(query.startsWith('days')?'Add as a deadline':'Run');
  await act(async()=>{command.click();await vi.dynamicImportSettled();});
  await act(async()=>vi.waitFor(async()=>expect(await exists()).toBe(true)));
  expect(host.querySelector('dialog[open]')).toBeNull();
  const undo=buttons().find(button=>button.textContent==='Undo')!;
  expect(undo).toBeDefined();expect(undo.closest('dialog')).toBeNull();
  await act(async()=>{undo.click();await vi.dynamicImportSettled();});
  await act(async()=>vi.waitFor(async()=>expect(await exists()).toBe(false)));
  expect(host.textContent).toContain('Undone');
 });
});
