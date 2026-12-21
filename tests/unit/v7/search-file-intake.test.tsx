import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';
import {clearIntakes,incomingIntake,intakeMounted,shareWaiting} from '../../../src/data/attachments/intake';
import {stageNative} from '../../../src/data/attachments/android';

const flags=vi.hoisted(()=>({fileIntake:true,universalSearch:true,actionBar:true}));
const state=vi.hoisted(()=>({home:{projects:[],due:0},atlas:{concepts:[]}}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:keyof typeof flags)=>!!flags[name]}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:state.home}),useAtlas:()=>({data:state.atlas})}));
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:async()=>null,searchCards:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[]})})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>false}));
vi.mock('../../../src/features/money/amountReveal',()=>({useAmountsRevealed:()=>false}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:async()=>[]}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null}),useNow:()=>Date.now()}));
vi.mock('../../../src/data/quick-captures',()=>({getQuickCaptureApi:()=>({
  listOpen:async()=>({items:[],total:0}),retryCleanup:async()=>{},
})}));
let root:Root,host:HTMLElement,client:QueryClient,count=0;
const close=vi.fn(),navigate=vi.fn();
const show=(moneyOnly:boolean,query='')=>act(async()=>{
  root.render(<QueryClientProvider client={client}><SearchSheet moneyOnly={moneyOnly}
    initial={{query,activeId:null,expanded:[]}} onPick={navigate} onClose={close}/></QueryClientProvider>);
});
function receive(){
  const draft=incomingIntake();
  const ok=stageNative(draft,{kind:'file',id:'fixture-'+(++count),references:[{
    transientRef:'private-reference',source:'share',displayName:'lesson.pdf',declaredType:'application/pdf',
    size:1024,accessState:'ready',
  }]},{shareAck:vi.fn(async()=>{})},'fixture',()=>true);
  expect(ok).toBe(true);
  return draft;
}
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  Object.assign(flags,{fileIntake:true,universalSearch:true,actionBar:true});
  history.replaceState({},'','/?demo=0#/money');
  publishAuth({id:'owner'});
  host=document.createElement('div');document.body.append(host);
  root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();client.clear();
  clearIntakes();publishAuth(null);vi.clearAllMocks();
});
it.each([
  [false,true,false],[true,false,false],[true,true,true],
])('shows the waiting share with universalSearch=%s, actionBar=%s, moneyOnly=%s',async(universalSearch,actionBar,moneyOnly)=>{
  flags.universalSearch=universalSearch;flags.actionBar=actionBar;
  const pending=receive();await show(moneyOnly);
  await act(async()=>{await vi.dynamicImportSettled();});
  await vi.waitFor(()=>expect(document.body.textContent).toContain('Use files in…'));
  expect(document.body.textContent).toContain('lesson.pdf');
  expect(document.body.textContent).not.toContain('private-reference');
  expect(shareWaiting()).toBe(false);
  expect(intakeMounted(pending)).toBe(true);
  expect(navigate).not.toHaveBeenCalled();expect(location.hash).toBe('#/money');
});
it('preserves a typed Search under a file handoff and isolates the next owner',async()=>{
  flags.actionBar=false;
  await show(false,'existing query');
  const field=host.querySelector<HTMLInputElement>('[role=combobox]')!;
  expect(field.value).toBe('existing query');
  await act(async()=>{receive();window.dispatchEvent(new Event('v7:search'));await vi.dynamicImportSettled();});
  await vi.waitFor(()=>expect(document.body.textContent).toContain('lesson.pdf'));
  expect(field.isConnected).toBe(true);expect(field.value).toBe('existing query');
  await act(async()=>publishAuth({id:'someone-else'}));
  expect(document.body.textContent).not.toContain('lesson.pdf');
  expect(navigate).not.toHaveBeenCalled();
});
it('keeps ordinary Search unchanged without a waiting share, and with file intake off',async()=>{
  flags.actionBar=false;
  await show(false);
  expect(document.querySelector('.attachment-row')).toBeNull();
  flags.fileIntake=false;
  await act(async()=>{receive();window.dispatchEvent(new Event('v7:search'));await vi.dynamicImportSettled();});
  expect(document.querySelector('.attachment-row')).toBeNull();
  expect(document.body.textContent).not.toContain('lesson.pdf');
});

it('delivers to the mounted enhanced bar without opening a second editor',async()=>{
  await show(false,'note first');
  await act(async()=>{
    const draft=receive();
    expect(intakeMounted(draft)).toBe(true);
  });
  expect(document.body.textContent).toContain('lesson.pdf');
  expect(document.querySelector('[aria-label="Quick capture text"]')).toBeNull();
  expect(shareWaiting()).toBe(false);
});
