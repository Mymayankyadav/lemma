import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,onTestFinished,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import type {SearchSnapshot} from '../../../src/app/v7/searchModel';
import {publishAuth} from '../../../src/data/authBoundary';
import {LemmaError} from '../../../src/data/api';
import {setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo';

const f=vi.hoisted(()=>({
  intake:false, on:[] as string[], locked:true, workflows:false, enabled:true, paths:[] as unknown[], project:vi.fn(), index:vi.fn(), browser:vi.fn(), external:vi.fn(),
  pick:vi.fn(), close:vi.fn(), execute:vi.fn(), money:undefined as unknown,
}));
vi.mock('../../../src/workflows/hosts',()=>({listWorkflowTasks:vi.fn(async()=>[
  {task_ref:'demoTask000',title:'Reading',retention_until:new Date(Date.now()+60000).toISOString()},
]),listWorkflowHosts:vi.fn(async()=>[])}));
vi.mock('../../../src/data/workflows',()=>({workflowStore:()=>({list:async()=>[],runs:async()=>[
  {run_id:'former',state:'done'}, {run_id:'current',state:'running'},
]})}));
vi.mock('../../../src/data/hooks',()=>({
  useHome:()=>({data:{projects:f.paths}}),useProjects:()=>({data:f.paths}),useSubjects:()=>({data:[]}),useSettings:()=>({data:undefined}),
}));
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:f.project,getSettings:async()=>({})})}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:f.index}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='universalSearch'||(f.workflows&&name==='workflows')||(f.intake&&name==='fileIntake')||f.on.includes(name)||(name==='actionBar'&&f.enabled)}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({data:f.money})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>f.locked}));
vi.mock('../../../src/features/money/amountReveal',()=>({useAmountsRevealed:()=>false}));
vi.mock('../../../src/app/v7/focus',()=>({useActiveFocus:()=>({entry:null}),useNow:()=>Date.now()}));
vi.mock('../../../src/features/search/browserProviders',()=>({
  browserSearchProviders:[{id:'local',budgetMs:500,search:f.browser,localOnly:true},{id:'remote',budgetMs:300,search:f.external}],
  hasBrowserSearch:()=>false,hasBrowserSuggestions:()=>false,hasBrowserSearchSettings:()=>false,
}));
vi.mock('../../../src/features/search/commands',async original=>({
  ...await original<typeof import('../../../src/features/search/commands')>(),runSearchCommand:f.execute,
}));

let host:HTMLElement,root:Root,client:QueryClient;
const path={id:'p',slug:'topology',title:'Topology',subject:{id:'s',name:'Maths'},current:{id:'c',title:'Open sets'}};
const detail={project:{...path,subjectId:'s'},checkpoints:[{id:'c',code:'open',title:'Open sets',ui:'now'}]};
const field=()=>host.querySelector<HTMLInputElement>('[role=combobox]')!;
const options=()=>[...host.querySelectorAll<HTMLElement>('[role=option]')];
const key=(key:string)=>act(async()=>{field().dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));});
const render=(query:string,initial?:SearchSnapshot)=>act(async()=>{
  root.render(<QueryClientProvider client={client}><SearchSheet initial={initial??{query,activeId:null,expanded:[]}}
    onPick={f.pick} onClose={f.close}/></QueryClientProvider>);
});
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=0');
  publishAuth({id:'owner'});f.enabled=true;f.workflows=false;f.intake=false;f.on=[];f.locked=true;f.paths=[path];f.money=undefined;
  f.browser.mockResolvedValue([]);f.external.mockResolvedValue([]);f.project.mockResolvedValue(detail);f.index.mockResolvedValue([]);
  host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();client.clear();publishAuth(null);vi.resetAllMocks();
});

it('keeps the original sheet markup with the action flag off',async()=>{
  f.enabled=false;await render('Topology');
  expect(host.querySelector('.lemma-bar')?.className).toBe('lemma-bar');
  expect(field().placeholder).toBe('Search, ask or type a command');
  expect(host.querySelector('.lemma-bar-footer')).toBeTruthy();
  expect(host.querySelector('.bar-action-card,.bar-idle')).toBeNull();
  expect(f.project).not.toHaveBeenCalled();expect(f.index).toHaveBeenCalledTimes(1);
});
it('names one best match as a sentence, keeps Ask last and restores cursor and scroll on Back',async()=>{
  await render('Open Topology');
  const card=host.querySelector('[aria-label="Best match. Topology. Open sets"]')!;
  expect(card.textContent).toContain('On device');
  expect(card.closest('[role=listbox]')).toBeNull();
  expect(options().at(-1)?.dataset.group).toBe('Ask');
  field().setSelectionRange(4,7);host.querySelector('.lemma-bar-results')!.scrollTop=53;
  await key('Enter');
  expect(f.pick).toHaveBeenCalledWith(expect.objectContaining({to:'/p/topology/cp/open'}),expect.anything());
  await act(async()=>root.unmount());root=createRoot(host);await render('',f.pick.mock.calls[0][1]);
  expect(field().value).toBe('Open Topology');
  expect([field().selectionStart,field().selectionEnd]).toEqual([4,7]);
  expect(host.querySelector('.lemma-bar-results')!.scrollTop).toBe(53);
  await key('Escape');expect(f.close).toHaveBeenCalledOnce();
});
// A cached path whose title only contains the query: it is an on-device row, never an exact-match proposal.
const drills={...path,id:'drills',slug:'drills',title:'Sheet seven drills'};
const handoutRow=()=>options().find(el=>el.textContent?.includes('Implication practice handout'));
const drillsRow=()=>options().find(el=>el.textContent?.includes('Sheet seven drills'));
async function openAccountSource(){
  f.paths=[drills];
  f.index.mockResolvedValue([{kind:'source',ref_id:'handout',title:'Implication practice handout',
    snippet:'sheet seven',url:'/p/logic?tab=sources&source=handout',host:null,score:.8}]);
  await render('sheet seven');
  // Typing asks only the owner's own index, beside the on-device paths.
  expect(f.index).toHaveBeenCalledExactlyOnceWith('sheet seven',expect.anything());
  expect(handoutRow()).toBeTruthy();expect(drillsRow()).toBeTruthy();
  await key('Enter');
  // Enter submits the same text to the owner's index only.
  expect(f.index).toHaveBeenCalledTimes(2);expect(f.index).toHaveBeenLastCalledWith('sheet seven',expect.anything());
  expect(drillsRow()).toBeUndefined();
  const row=handoutRow()!;
  await act(async()=>row.click());
  expect(f.pick.mock.calls[0][0].to).toBe('/p/logic?tab=sources&source=handout');
  await act(async()=>root.unmount());
  f.index.mockClear();root=createRoot(host);
  return f.pick.mock.calls[0][1] as SearchSnapshot;
}
it('restores a submitted account result on Back and keeps later edits away from external providers',async()=>{
  const saved=await openAccountSource();
  await render('',saved);
  expect(f.index).toHaveBeenCalledExactlyOnceWith('sheet seven',expect.anything());
  expect(handoutRow()?.getAttribute('aria-selected')).toBe('true');
  expect(drillsRow()).toBeUndefined();
  await key('Enter');
  expect(f.pick).toHaveBeenCalledTimes(2);
  const back=f.pick.mock.calls[1][1] as SearchSnapshot;
  await act(async()=>root.unmount());root=createRoot(host);await render('',back);
  f.index.mockClear();
  for(const query of ['sheet sev','sheet seven']){
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),query);
      field().dispatchEvent(new Event('input',{bubbles:true}));
    });
  }
  expect(f.index.mock.calls.map(call=>call[0])).toEqual(['sheet sev','sheet seven']);
  expect(drillsRow()).toBeTruthy();
  expect(f.external).not.toHaveBeenCalled();
});
it.each(['copy','query','scope','selection','private','owner'])('does not restore submitted search for a changed %s',async change=>{
  const saved=await openAccountSource();
  if(change==='query')saved.query='seven drills';
  if(change==='selection')saved.activeId='lemma:source:another';
  if(change==='scope')saved.universal={...saved.universal!,scope:'study'};
  if(change==='private')saved.universal={...saved.universal!,privateMoney:true};
  if(change==='owner')publishAuth({id:'another-owner'});
  await render('',change==='copy'?{...saved}:saved);
  // A restored submission hides on-device paths (see the Back test); an unrestored one keeps them.
  if(change==='private'){expect(f.index).not.toHaveBeenCalled();expect(drillsRow()).toBeUndefined();}
  else{expect(f.index).toHaveBeenCalledExactlyOnceWith(saved.query,expect.anything());expect(drillsRow()).toBeTruthy();}
  expect(f.external).not.toHaveBeenCalled();
});
it('prevents Enter during composition and defers selection changes until composition ends',async()=>{
  await render('Open Topology');
  await act(async()=>{
    field().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),'積分');
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
  await key('Enter');expect(f.pick).not.toHaveBeenCalled();
  expect(host.querySelector('.bar-action-card')).toBeTruthy();
  await act(async()=>{field().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));});
  expect(field().value).toBe('積分');expect(host.querySelector('.bar-action-card')).toBeNull();
});
it('clarifies tied paths and ignores Enter',async()=>{
  f.paths=[path,{...path,id:'other',subject:{id:'s2',name:'Analysis'}}];await render('Open Topology');
  await key('Enter');expect(f.pick).not.toHaveBeenCalled();expect(f.project).not.toHaveBeenCalled();
  const chooser=host.querySelector('[aria-label="Which one?"]')!;
  expect(chooser.querySelectorAll('button')).toHaveLength(2);expect(chooser.textContent).toContain('Analysis');
  expect(options().at(-1)?.dataset.group).toBe('Ask');
});
it('appends a late local result after the selected row without sending partial text to external providers',async()=>{
  let finish!:(rows:unknown[])=>void;
  f.browser.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  await render('Top');await key('ArrowUp');
  const selected=field().getAttribute('aria-activedescendant');
  expect(options()[0].textContent).toContain('Topology');
  await act(async()=>finish([{id:'other',group:'Browser',score:1,title:'Other',action:{type:'browser',url:'https://example.org'}}]));
  expect(field().getAttribute('aria-activedescendant')).toBe(selected);
  expect(options().at(-1)?.dataset.group).toBe('Ask');
  expect(options()[0].textContent).toContain('Topology');expect(host.textContent).toContain('Other');
  expect(f.index).toHaveBeenCalledExactlyOnceWith('Top',expect.anything());expect(f.external).not.toHaveBeenCalled();
  await key('Enter');expect(f.pick.mock.calls[0][0].to).toBe('/p/topology');
});
it('OS-L86 shows account results from the owner index while typing, without Enter',async()=>{
  f.paths=[];
  f.index.mockResolvedValue([{kind:'source',ref_id:'handout',title:'Implication practice handout',
    snippet:'sheet seven',url:'/p/logic?tab=sources&source=handout',host:null,score:.8}]);
  await render('sheet seven');
  expect(f.index).toHaveBeenCalledExactlyOnceWith('sheet seven',expect.anything());
  const group=host.querySelector('[role=group][aria-label="Lemma, 1 result"]');
  expect(group?.textContent).toContain('Implication practice handout');
  expect(options().at(-1)?.dataset.group).toBe('Ask');
  expect(f.pick).not.toHaveBeenCalled();expect(f.execute).not.toHaveBeenCalled();
});
it('OS-L86 sends no partial typing to an attached agent or any other outbound path',async()=>{
  const {listWorkflowTasks}=await import('../../../src/workflows/hosts');
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  const fetched=vi.fn(async()=>new Response('[]'));vi.stubGlobal('fetch',fetched);
  const beacon=vi.fn(()=>true);Object.defineProperty(navigator,'sendBeacon',{value:beacon,configurable:true});
  try{
    f.workflows=true;await render('');
    await act(async()=>{await vi.waitFor(()=>expect(host.textContent).toContain('Workflow · Reading'));});
    const before=vi.mocked(listWorkflowTasks).mock.calls.length;
    const typed:string[]=[];
    for(const text of ['s','sh','sheet','sheet seven','Ask Claude about sheet seven','open topo','task bu']){
      typed.push(text);
      await act(async()=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),text);
        field().dispatchEvent(new Event('input',{bubbles:true}));
      });
      expect(options().at(-1)?.dataset.group??'Ask').toBe('Ask');
    }
    // The only request is the owner-scoped index, with exactly the typed text; captures stay local.
    for(const [query] of f.index.mock.calls)expect(typed).toContain(query);
    expect(f.index.mock.calls.map(call=>call[0])).not.toContain('task bu');
    expect(f.external).not.toHaveBeenCalled();
    expect(vi.mocked(listWorkflowTasks).mock.calls.length).toBe(before);
    expect(opened).not.toHaveBeenCalled();expect(fetched).not.toHaveBeenCalled();expect(beacon).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();expect(f.pick).not.toHaveBeenCalled();
  }finally{
    vi.unstubAllGlobals();Reflect.deleteProperty(navigator,'sendBeacon');
  }
});
it.each(['/timer 25','task physics','Focus for 25 minutes on topology','just text'])(
 'does not write on Enter for %s',async query=>{
  await render(query);await key('Enter');
  expect(f.pick).not.toHaveBeenCalled();expect(f.execute).not.toHaveBeenCalled();
  if(query.startsWith('/timer')) {
    expect(host.querySelector('[role=listbox]')?.textContent).not.toContain('Start a 25-minute timer');
    expect(host.querySelector('.bar-action-card button')?.textContent).toContain('Start a 25-minute timer');
  }
});

it('shows only an active owner workflow in Now and uses the existing workflow route',async()=>{
  f.workflows=true;await render('');
  await act(async()=>{await vi.waitFor(()=>expect(host.textContent).toContain('Workflow · Reading'));});
  const run=host.querySelector<HTMLButtonElement>('[aria-label=Now] button')!;
  await act(async()=>{run.click();});
  expect(f.pick.mock.calls[0][0].to).toBe('/life?section=workflows&task=demoTask000&run=current');
});

it('keeps an edited capture past expiry and requires review then a separate Save',async()=>{
  const {createDemoQuickCaptureApi}=await import('../../../src/data/quick-captures/demo');
  const {setQuickCaptureApiForTests}=await import('../../../src/data/quick-captures');
  const api=createDemoQuickCaptureApi(),save=vi.spyOn(api,'save');
  setQuickCaptureApiForTests(api);onTestFinished(()=>setQuickCaptureApiForTests(null));
  const time=Date.now(),clock=vi.spyOn(Date,'now').mockReturnValue(time);
  const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label)!;
  try{
    history.replaceState({},'','/?demo=1');
    await render('note first');
    const text=host.querySelector('textarea')!;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(text,'kept after five minutes');
      text.dispatchEvent(new Event('input',{bubbles:true}));
    });
    clock.mockReturnValue(time+300001);
    await act(async()=>button('Save note').click());
    expect(save).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Review the draft before saving.');
    await render('note first');
    expect(host.querySelector('textarea')?.value).toBe('kept after five minutes');
    await act(async()=>button('Review draft').click());
    expect(save).not.toHaveBeenCalled();
    expect(host.querySelector('textarea')?.value).toBe('kept after five minutes');
    await act(async()=>button('Save note').click());
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({body:'kept after five minutes'}));
  }finally{clock.mockRestore();setQuickCaptureApiForTests(null);}
});

it('cannot review a stale capture after the owner changes',async()=>{
  const time=Date.now(),clock=vi.spyOn(Date,'now').mockReturnValue(time);
  try{
    await render('note private draft');
    clock.mockReturnValue(time+300001);
    await render('note private draft');
    const review=[...host.querySelectorAll('button')].find(b=>b.textContent==='Review draft')!;
    expect(review).toBeTruthy();
    await act(async()=>{publishAuth({id:'another-owner'});review.click();});
    expect(host.textContent).not.toContain('Review draft');
    expect(host.querySelector('textarea')).toBeNull();
    expect(field().value).toBe('');
  }finally{clock.mockRestore();}
});

it('keeps an open editor and its unsaved text when the Money snapshot and the path list refresh',async()=>{
  const {createDemoTaskApi}=await import('../../../src/data/tasks/demo');
  const {setTaskApiForTests}=await import('../../../src/data/tasks');
  await import('../../../src/features/tasks/v7/TaskSheetV7');
  setTaskApiForTests(createDemoTaskApi());
  const title=()=>[...document.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('dialog input,dialog textarea')]
    .find(field=>field.value.startsWith('Read'));
  const refresh=async(asOf:string)=>{
    // Live data: the snapshot always carries a new time and the home list can change with it.
    f.money={asOf,settings:{blurAmounts:true}};f.paths=[{...path,lastActivityAt:asOf}];
    await render('task Read due tomorrow');
  };
  try{
    await refresh('2026-12-21T09:00:00Z');
    await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Open in editor')!.click());
    await act(async()=>{await vi.waitFor(()=>expect(title()).toBeTruthy());});
    await act(async()=>{
      const field=title()!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value')!.set!.call(field,'Read the chapter I typed here');
      field.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const before=title();
    await refresh('2026-12-21T09:00:20Z');
    expect(title()).toBe(before);
    expect(title()?.value).toBe('Read the chapter I typed here');
  }finally{setTaskApiForTests(null);}
});

it('offers text typed in the Note box again after Search closes, with its files, for the same owner only',async()=>{
  f.intake=true;
  const box=()=>host.querySelector<HTMLTextAreaElement>('textarea')!;
  const write=async(text:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(box(),text);
    box().dispatchEvent(new Event('input',{bubbles:true}));
  });
  const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label||b.getAttribute('aria-label')===label);
  const reopen=async()=>{await act(async()=>root.unmount());root=createRoot(host);await render('');};
  const text='Ask about sheet seven\nsecond line\nthird line';
  await render('');
  await act(async()=>button('Capture')!.click());
  await write(text);
  const picker=host.querySelector<HTMLInputElement>('input[aria-label="Choose attachments"]')!;
  Object.defineProperty(picker,'files',{value:[new File(['x'],'sheet.pdf',{type:'application/pdf'})]});
  await act(async()=>{picker.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(box().value).toBe(text);
  await key('Escape');expect(f.close).toHaveBeenCalledOnce();
  await reopen();
  expect(field().value).toBe('');expect(box()).toBeNull();
  // A second draft does not replace the first one.
  await act(async()=>button('Note · Ask about sheet seven')!.click());
  expect(box().value).toBe(text);expect(host.textContent).toContain('sheet.pdf');
  await reopen();await render('task Read');
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),'task Read');
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
  await write('Read chapter two');
  await reopen();
  expect(button('Task · Read chapter two')).toBeTruthy();expect(button('Note · Ask about sheet seven')).toBeTruthy();
  await act(async()=>button('Discard Task · Read chapter two')!.click());
  expect(button('Task · Read chapter two')).toBeUndefined();
  await reopen();
  expect(button('Task · Read chapter two')).toBeUndefined();expect(button('Note · Ask about sheet seven')).toBeTruthy();
  expect(JSON.stringify([localStorage,sessionStorage,history.state])).not.toContain('sheet seven');
  await act(async()=>publishAuth({id:'another-owner'}));
  expect(host.textContent).not.toContain('sheet seven');expect(host.textContent).not.toContain('sheet.pdf');
});

const titles=()=>options().map(el=>el.querySelector('.lemma-bar-title')?.textContent);
const groups=()=>options().map(el=>el.dataset.group);
it('opens an address and copies an answer on Enter, also after an arrow key selects the row',async()=>{
  const opened=vi.spyOn(window,'open').mockReturnValue(null);
  const writeText=vi.fn(async()=>undefined);
  Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
  try{
    await render('https://example.org/notes');await key('Enter');
    expect(opened).toHaveBeenCalledExactlyOnceWith('https://example.org/notes','_blank','noopener,noreferrer');
    await key('ArrowUp');await key('Enter');expect(opened).toHaveBeenCalledTimes(2);
    await act(async()=>root.unmount());root=createRoot(host);
    await render('12*7');await key('Enter');
    expect(writeText).toHaveBeenCalledExactlyOnceWith('84');
  }finally{opened.mockRestore();Reflect.deleteProperty(navigator,'clipboard');}
});
it('opens the first Money result and New research on Enter',async()=>{
  const {buildMoneyPersona}=await import('../../../src/data/money/persona');
  f.on=['money','moneyInvest','researchRuns'];f.locked=false;f.money=buildMoneyPersona();
  await render('balance');
  expect(options()[0].dataset.group).toBe('Money');
  await key('Enter');expect(f.pick.mock.calls[0][0].to).toMatch(/^\/money/);
  await act(async()=>root.unmount());root=createRoot(host);
  await render('/research');
  expect(options()[0].textContent).toContain('New research with Claude');
  f.execute.mockResolvedValue({message:'Research setup opened',undo:vi.fn()});
  await key('Enter');expect(f.execute).toHaveBeenCalledOnce();expect(f.execute.mock.calls[0][0].id).toBe('research');
});
it('sends nothing on Enter for a selected Web or Ask row',async()=>{
  f.paths=[];const opened=vi.spyOn(window,'open').mockReturnValue(null);
  await render('just text');
  await act(async()=>{await vi.waitFor(()=>expect(groups()).toEqual(['Web','Ask']));});
  await key('ArrowDown');await key('Enter');await key('ArrowUp');await key('Enter');
  expect(opened).not.toHaveBeenCalled();opened.mockRestore();
});

const card=(title:string)=>({kind:'card',ref_id:title,title,snippet:'',url:'/p/logic/card/1',host:null,score:.8});
it.each([
  ['order topology',false],['order',false],['run length encoding',false],['view goal',false],['stock view',false],
  ['buy graph paper','cart'],['daily limit','Money views'],
])('keeps the ordinary results for "%s"',async(query,shown)=>{
  f.paths=[];f.on=['workflows','money','moneyWorkspace','customViews','moneyWidgetProposals'];f.locked=false;
  f.index.mockResolvedValue(['Alpha','Beta','Gamma','Delta'].map(name=>card(query+' '+name)));
  await render(query);
  await act(async()=>{await vi.waitFor(()=>expect(titles()).toContain(query+' Alpha'));});
  await act(async()=>{await vi.dynamicImportSettled();});
  expect(f.index).toHaveBeenCalledExactlyOnceWith(query,expect.anything());
  expect(groups().at(-1)).toBe('Ask');
  expect(options()).toHaveLength(shown?4:6);
  const cart=host.textContent!.includes('Lemma can prepare a cart'),views=!!host.querySelector('[aria-label="Money views"]');
  expect({cart,views}).toEqual({cart:shown==='cart',views:shown==='Money views'});
  expect(host.querySelector('.bar-action-card:not([hidden])')).toBe(shown==='cart'?host.querySelector('.bar-action-card'):null);
  // The words stay ordinary: they are not kept as private Money text for the next visit.
  await act(async()=>options()[0].click());
  expect(f.pick.mock.calls[0][1].universal.privateMoney).toBeUndefined();
});
it('finds a saved task under the cart card and keeps an explicit widget request on this device',async()=>{
  f.paths=[];f.on=['workflows','money','moneyWorkspace','customViews','moneyWidgetProposals'];f.locked=false;
  f.index.mockResolvedValue([{kind:'task',ref_id:'t',title:'Buy milk',snippet:'',url:'/tasks?task=t',host:null,score:.9}]);
  await render('buy milk');
  await act(async()=>{await vi.waitFor(()=>expect(titles()).toContain('Buy milk'));});
  await act(async()=>root.unmount());root=createRoot(host);f.index.mockClear();
  await render('daily limit widget');
  expect(host.querySelector('[aria-label="Money views"]')).toBeTruthy();
  expect(f.index).not.toHaveBeenCalled();expect(groups()).not.toContain('Ask');expect(groups()).not.toContain('Web');
});

// The rows a live account returns for a path that New path created: 'unassigned' in the list, an empty subject in the detail.
async function noSubject(){
  const [{summaryMetadata},{projectRow}]=await Promise.all([
    import('../../../src/data/live/project-summary'),import('../../../src/data/live/helpers')]);
  const row={id:'p',slug:'topology',title:'Topology',goal:null,style:null,status:'planning',subject_id:null,created_at:'2026-12-20T00:00:00Z'};
  f.paths=[{...projectRow(row),...summaryMetadata(row,new Map()),current:{id:'c',title:'Open sets'}}];
  f.project.mockResolvedValue({project:projectRow(row),checkpoints:detail.checkpoints});
}
it('opens a path without a subject by name',async()=>{
  await noSubject();
  for(const query of ['Topology','Open Topology']){
    await render(query);
    expect(host.querySelector('[aria-label="Best match. Topology. Open sets"]')).toBeTruthy();
    expect(host.textContent).not.toContain('renamed or removed');
    await act(async()=>host.querySelector<HTMLButtonElement>('[data-action-open]')!.click());
    expect(f.pick.mock.calls.at(-1)![0].to).toBe('/p/topology/cp/open');
    await act(async()=>root.unmount());root=createRoot(host);
  }
  await render('Focus for 25 minutes on Topology');
  expect(host.textContent).toContain('Start a 25-minute timer');
});
it('says that a new path has no checkpoint yet and opens the path instead',async()=>{
  await noSubject();
  f.paths=[{...f.paths[0] as object,current:null}];
  const {project}=await f.project();
  const query='focus for 25 minutes on Topology';
  const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label);
  const done={id:'c',code:'open',title:'Open sets',ui:'done',planState:'active',position:0};
  for(const [checkpoints,message] of [[[],'This path has no checkpoint yet'],[[{...done,planState:'proposed'}],'This path has no checkpoint yet'],
    [[done],'This path has no active checkpoint']] as const){
    f.project.mockResolvedValue({project,checkpoints});
    await render(query);
    expect(host.textContent).toContain(message);expect(host.textContent).not.toContain('renamed or removed');
    await act(async()=>button('Open path')!.click());
    expect(f.pick.mock.calls.at(-1)![0]).toMatchObject({to:'/p/topology',title:'Topology'});
    await act(async()=>root.unmount());root=createRoot(host);
  }
  // The path is read again before it opens.
  await render(query);f.pick.mockClear();
  f.project.mockRejectedValue(new LemmaError('not_found','gone'));
  await act(async()=>button('Open path')!.click());
  expect(f.pick).not.toHaveBeenCalled();expect(host.textContent).toContain('That path was renamed or removed');
  expect(button('Open path')).toBeUndefined();
});
it('offers the path when the checkpoint on the card is no longer current',async()=>{
  const moved={...detail,checkpoints:[{...detail.checkpoints[0],id:'next',code:'closed',title:'Closed sets'}]};
  const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label);
  for(const [query,action] of [['Open Topology','Open checkpoint'],['Focus for 25 minutes on Topology','Start & open']]){
    f.project.mockResolvedValue(detail);await render(query);
    f.project.mockResolvedValue(moved);
    await act(async()=>button(action)!.click());
    expect(f.pick).not.toHaveBeenCalled();
    await act(async()=>button('Open path')!.click());
    expect(f.pick.mock.calls[0][0].to).toBe('/p/topology');
    f.pick.mockClear();await act(async()=>root.unmount());root=createRoot(host);
  }
  // A checkpoint found by its name in a list that is out of date.
  f.project.mockResolvedValue(moved);await render('Open open sets');
  await act(async()=>button('Open path')!.click());
  expect(f.pick.mock.calls[0][0].to).toBe('/p/topology');
});
it('opens the checkpoint when no timer length is known',async()=>{
  await render('focus on Topology');
  await act(async()=>[...host.querySelectorAll('button')].find(b=>b.textContent==='Open checkpoint')!.click());
  expect(f.pick.mock.calls[0][0].to).toBe('/p/topology/cp/open');
});
it('keeps the path row and never says renamed when one read fails or the words name no path',async()=>{
  f.project.mockRejectedValue(new LemmaError('server','busy'));
  await render('Topology');
  expect(titles()).toContain('Topology');expect(host.querySelector('.bar-action-card')).toBeNull();
  await key('ArrowUp');await key('Enter');expect(f.pick.mock.calls[0][0].to).toBe('/p/topology');
  await act(async()=>root.unmount());root=createRoot(host);
  await render('Open Topology');
  expect(host.textContent).toContain('This needs a connection.');expect(titles()).toContain('Topology');
  await act(async()=>root.unmount());root=createRoot(host);
  for(const query of ['open sets in the plane','Focus on breathing']){
    await render(query);expect(host.querySelector('.bar-action-card')).toBeNull();
    expect(host.textContent).not.toContain('renamed or removed');
    await act(async()=>root.unmount());root=createRoot(host);
  }
  // A card that opens nothing after a tap gives the row back.
  f.project.mockResolvedValue(detail);
  await render('Topology');expect(titles()).not.toContain('Topology');
  f.project.mockRejectedValue(new LemmaError('server','busy'));
  await act(async()=>host.querySelector<HTMLButtonElement>('[data-action-open]')!.click());
  expect(host.textContent).toContain('This needs a connection.');expect(titles()).toContain('Topology');
  await act(async()=>root.unmount());root=createRoot(host);
  // A path that is really gone still says so, with fresh results below.
  f.project.mockRejectedValue(new LemmaError('not_found','gone'));
  await render('Open Topology');
  expect(host.textContent).toContain('That path was renamed or removed');expect(titles()).toContain('Topology');
});
it('keeps every other matching path beside the one on the card',async()=>{
  f.paths=[{...path,title:'Analysis'},{...path,id:'real',slug:'real-analysis',title:'Real Analysis'}];
  f.project.mockResolvedValue({...detail,project:{...detail.project,title:'Analysis'}});
  await render('Analysis');
  expect(host.querySelector('.bar-action-card h2')?.textContent).toBe('Analysis');
  expect(titles()).toContain('Real Analysis');expect(titles()).not.toContain('Analysis');
});

const box=()=>host.querySelector<HTMLTextAreaElement>('textarea')!;
const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===label||b.getAttribute('aria-label')===label);
const press=(label:string)=>act(async()=>{button(label)!.click();});
const write=(into:HTMLInputElement|HTMLTextAreaElement,value:string)=>act(async()=>{
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(into),'value')!.set!.call(into,value);
  into.dispatchEvent(new Event('input',{bubbles:true}));
});
const attach=(name:string)=>act(async()=>{
  const picker=host.querySelector<HTMLInputElement>('input[aria-label="Choose attachments"]')!;
  Object.defineProperty(picker,'files',{configurable:true,value:[new File(['x'],name,{type:'image/png'})]});
  picker.dispatchEvent(new Event('change',{bubbles:true}));
});
const reopen=async()=>{await act(async()=>root.unmount());root=createRoot(host);await render('');};
it.each(['note buy milk','task buy milk','lunch 120','topology'])('keeps the files of an unsaved draft out of "%s"',async next=>{
  f.intake=true;await render('');
  await write(field(),'note lecture');await write(box(),'lecture three');await attach('board.png');
  // In the same Search.
  await write(field(),next);
  expect(host.textContent).not.toContain('board.png');expect(host.textContent).not.toContain('Tasks cannot hold files');
  // In the next Search.
  await reopen();await write(field(),next);
  expect(host.textContent).not.toContain('board.png');expect(host.textContent).not.toContain('Tasks cannot hold files');
  await attach('milk.png');
  await write(field(),'');await reopen();
  await press('Note · lecture three');
  expect(field().value).toBe('note lecture');expect(box().value).toBe('lecture three');
  expect(host.textContent).toContain('board.png');expect(host.textContent).not.toContain('milk.png');
});
it('keeps two drafts with the same first words and gives each its own files',async()=>{
  f.intake=true;await render('');
  await press('Capture');await write(box(),'first');await attach('one.png');
  await reopen();
  await press('Capture');expect(box().value).toBe('');await write(box(),'second');await attach('two.png');
  await reopen();
  await press('Note · first');
  expect(box().value).toBe('first');expect(host.textContent).toContain('one.png');expect(host.textContent).not.toContain('two.png');
  await reopen();
  await press('Note · second');
  expect(box().value).toBe('second');expect(host.textContent).toContain('two.png');expect(host.textContent).not.toContain('one.png');
});
it('offers a draft that was only typed in the search field again, with its files',async()=>{
  f.intake=true;await render('');
  await write(field(),'note lecture 3 board and remarks');await attach('board.png');
  await reopen();
  await press('Note · lecture 3 board and remarks');
  expect(box().value).toBe('lecture 3 board and remarks');expect(host.textContent).toContain('board.png');
  await write(field(),'note lecture 4');expect(host.textContent).toContain('board.png');
  await reopen();
  expect(button('Note · lecture 3 board and remarks')).toBeUndefined();
  await press('Discard Note · lecture 4');
  await reopen();
  expect(host.textContent).not.toContain('Unsaved');expect(host.textContent).not.toContain('board.png');
});
it('keeps a word that the keyboard still composes when Search closes',async()=>{
  await render('');await write(field(),'note lecture');
  await act(async()=>{field().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));});
  await write(field(),'note lecture three');
  await reopen();
  expect(button('Note · lecture three')).toBeTruthy();expect(button('Note · lecture')).toBeUndefined();
});
it('offers files that were attached beside a search again after it closes',async()=>{
  f.intake=true;await render('');
  await write(field(),'topology');await attach('board.png');
  await reopen();
  await press('1 file');
  expect(field().value).toBe('topology');expect(host.textContent).toContain('board.png');
  // Back shows them again, so they are not listed a second time.
  await press('Open path');
  const visit=f.pick.mock.calls[0][1] as SearchSnapshot;
  await reopen();expect(button('1 file')).toBeTruthy();
  await act(async()=>root.unmount());root=createRoot(host);await render('',visit);
  expect(host.textContent).toContain('board.png');
  await write(field(),'');expect(button('1 file')).toBeUndefined();
});
it('starts an empty note after a saved one, also when Search closed without Done',async()=>{
  f.intake=true;const api=Object.assign(createDemoQuickCaptureApi(),{mode:'live' as const});setQuickCaptureApiForTests(api);onTestFinished(()=>setQuickCaptureApiForTests(null));
  await render('');
  await press('Capture');await write(box(),'read chapter two');await attach('page.png');
  await press('Save note');
  await act(async()=>{await vi.waitFor(()=>expect(host.textContent).toContain('Saved in Quick capture'));});expect((await api.listOpen()).total).toBe(1);
  await reopen();
  expect(host.textContent).not.toContain('Unsaved');
  await press('Capture');
  expect(host.textContent).not.toContain('Saved in Quick capture');
  expect(box().value).toBe('');expect(host.textContent).not.toContain('page.png');
});

/** The app opens from the sign-in saved on this device. No account is confirmed yet. */
async function unconfirmed(online:boolean) {
  await act(async()=>root.unmount());root=createRoot(host);
  vi.resetModules();vi.doMock('../../../src/data/env',()=>({supabaseUrl:'https://fixture.supabase.co'}));
  const owner='00000000-0000-4000-8000-000000000001';
  const claims=btoa(JSON.stringify({sub:owner,session_id:'00000000-0000-4000-8000-000000000002'}));
  localStorage.setItem('sb-fixture-auth-token',JSON.stringify({user:{id:owner},access_token:'header.'+claims+'.signature'}));
  const network=vi.spyOn(navigator,'onLine','get').mockReturnValue(online);
  onTestFinished(()=>{vi.doUnmock('../../../src/data/env');network.mockRestore();});
  const {default:Sheet}=await import('../../../src/app/v7/SearchSheet');
  const auth=await import('../../../src/data/authBoundary'),captures=await import('../../../src/data/quick-captures');
  const api=Object.assign((await import('../../../src/data/quick-captures/demo')).createDemoQuickCaptureApi(),{mode:'live' as const});
  captures.setQuickCaptureApiForTests(api);onTestFinished(()=>setQuickCaptureApiForTests(null));
  const open=async()=>{
    await act(async()=>root.unmount());root=createRoot(host);
    await act(async()=>root.render(<QueryClientProvider client={client}><Sheet onPick={f.pick} onClose={f.close}/></QueryClientProvider>));
  };
  await open();
  return {owner,api,open,network,confirm:(id:string|null)=>act(async()=>auth.publishAuth(id?{id}:null))};
}
it.each([[true,'Finishing sign-in…'],[false,'Connect to finish signing in.']])(
  'drafts before the saved sign-in is confirmed and holds back only saving (online: %s)',async(online,reason)=>{
  f.intake=true;const {owner,api,open,network,confirm}=await unconfirmed(online),save=vi.spyOn(api,'save');
  await write(field(),'task buy milk');
  expect(box().value).toBe('buy milk');expect(button('Save task')!.disabled).toBe(true);expect(host.textContent).toContain(reason);
  await write(field(),'note board');
  expect(box().value).toBe('board');expect(button('Save note')!.disabled).toBe(true);expect(host.textContent).toContain(reason);
  await write(box(),'board and remarks');await attach('board.png');
  await open();expect(button('Note · board and remarks')).toBeTruthy();
  network.mockReturnValue(true);
  await confirm(owner);
  await open();await press('Note · board and remarks');
  expect(host.textContent).not.toContain(reason);expect(host.textContent).toContain('board.png');
  await press('Save note');
  await act(async()=>{await vi.waitFor(()=>expect(save).toHaveBeenCalledOnce());});
  expect(save.mock.calls[0][0]).toMatchObject({body:'board and remarks',files:[{name:'board.png'}]});
});
it.each([['another owner','00000000-0000-4000-8000-000000000003'],['a sign-out',null]])('drops a draft of the saved sign-in on %s',async(_,id)=>{
  f.intake=true;const {open,confirm}=await unconfirmed(true);
  await write(field(),'note board');await write(box(),'private remarks');await attach('board.png');
  await confirm(id);
  expect(host.textContent).not.toContain('board.png');
  await open();
  expect(host.textContent).not.toContain('Unsaved');expect(host.textContent).not.toContain('private remarks');
});
