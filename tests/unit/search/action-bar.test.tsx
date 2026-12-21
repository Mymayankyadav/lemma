import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import type {SearchSnapshot} from '../../../src/app/v7/searchModel';
import {publishAuth} from '../../../src/data/authBoundary';

const f=vi.hoisted(()=>({
  workflows:false, enabled:true, paths:[] as unknown[], project:vi.fn(), index:vi.fn(), browser:vi.fn(), external:vi.fn(),
  pick:vi.fn(), close:vi.fn(), execute:vi.fn(),
}));
vi.mock('../../../src/workflows/hosts',()=>({listWorkflowTasks:async()=>[
  {task_ref:'demoTask000',title:'Reading',retention_until:new Date(Date.now()+60000).toISOString()},
]}));
vi.mock('../../../src/data/workflows',()=>({workflowStore:()=>({runs:async()=>[
  {run_id:'former',state:'done'}, {run_id:'current',state:'running'},
]})}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:{projects:f.paths}})}));
vi.mock('../../../src/data',()=>({getApi:()=>({getProject:f.project})}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:f.index}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='universalSearch'||(f.workflows&&name==='workflows')||(name==='actionBar'&&f.enabled)}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({})}));
vi.mock('../../../src/features/money/appLock',()=>({useMoneyLocked:()=>true}));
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
  publishAuth({id:'owner'});f.enabled=true;f.workflows=false;f.paths=[path];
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
async function openAccountSource(){
  f.paths=[];
  f.index.mockResolvedValue([{kind:'source',ref_id:'handout',title:'Implication practice handout',
    snippet:'sheet seven',url:'/p/logic?tab=sources&source=handout',host:null,score:.8}]);
  await render('sheet seven');
  expect(f.index).not.toHaveBeenCalled();
  await key('Enter');
  expect(f.index).toHaveBeenCalledExactlyOnceWith('sheet seven',expect.anything());
  const row=options().find(el=>el.textContent?.includes('Implication practice handout'))!;
  await act(async()=>row.click());
  expect(f.pick.mock.calls[0][0].to).toBe('/p/logic?tab=sources&source=handout');
  await act(async()=>root.unmount());
  f.index.mockClear();root=createRoot(host);
  return f.pick.mock.calls[0][1] as SearchSnapshot;
}
it('restores a submitted account result on Back and keeps editing local again',async()=>{
  const saved=await openAccountSource();
  await render('',saved);
  expect(f.index).toHaveBeenCalledExactlyOnceWith('sheet seven',expect.anything());
  expect(options().find(el=>el.textContent?.includes('Implication practice handout'))?.getAttribute('aria-selected')).toBe('true');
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
  expect(f.index).not.toHaveBeenCalled();
  expect(f.external).not.toHaveBeenCalled();
});
it.each(['copy','query','scope','selection','private','owner'])('does not restore submitted search for a changed %s',async change=>{
  const saved=await openAccountSource();
  if(change==='query')saved.query='edited phrase';
  if(change==='selection')saved.activeId='lemma:source:another';
  if(change==='scope')saved.universal={...saved.universal!,scope:'study'};
  if(change==='private')saved.universal={...saved.universal!,privateMoney:true};
  if(change==='owner')publishAuth({id:'another-owner'});
  await render('',change==='copy'?{...saved}:saved);
  expect(f.index).not.toHaveBeenCalled();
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
it('appends a late local result after the selected row without sending partial text to providers',async()=>{
  let finish!:(rows:unknown[])=>void;
  f.browser.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  await render('Top');await key('ArrowUp');
  const selected=field().getAttribute('aria-activedescendant');
  expect(options()[0].textContent).toContain('Topology');
  await act(async()=>finish([{id:'other',group:'Browser',score:1,title:'Other',action:{type:'browser',url:'https://example.org'}}]));
  expect(field().getAttribute('aria-activedescendant')).toBe(selected);
  expect(options().at(-1)?.dataset.group).toBe('Ask');
  expect(options()[0].textContent).toContain('Topology');expect(host.textContent).toContain('Other');
  expect(f.index).not.toHaveBeenCalled();expect(f.external).not.toHaveBeenCalled();
  await key('Enter');expect(f.pick.mock.calls[0][0].to).toBe('/p/topology');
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
  setQuickCaptureApiForTests(api);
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
