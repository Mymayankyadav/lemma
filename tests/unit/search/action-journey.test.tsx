import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import type {SearchSnapshot} from '../../../src/app/v7/searchModel';
import {LemmaError} from '../../../src/data/api';
import {publishAuth} from '../../../src/data/authBoundary';
import {buildMoneyPersona} from '../../../src/data/money/persona';
import {getQuickCaptureApi,setQuickCaptureApiForTests} from '../../../src/data/quick-captures';
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo';
import {setPresetApiForTests} from '../../../src/data/presets';
import {createDemoPresetApi} from '../../../src/data/presets/demo';
import {getStudyApi,setStudyApiForTests} from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {getTaskApi,setTaskApiForTests} from '../../../src/data/tasks';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import {priorRun} from '../../../src/data/workflows/manualRun';
import {runPath} from '../../../src/data/workflows/runModel';
import {blankPlan} from '../../../src/features/workflows/outline';

// Every request that can leave the device goes through one of these three, so together they are the remote log.
const remote=vi.hoisted(()=>({owner:'92000000-0000-4000-8000-000000000001',rpc:vi.fn(),index:vi.fn(),project:vi.fn(),paths:[] as unknown[],money:undefined as unknown}));
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  owner:remote.owner,sessionId:'session',assertCurrent:()=>undefined,client:{rpc:remote.rpc},
}),moneySessionKey:()=>null}));
vi.mock('../../../src/data/search/searchEverything',()=>({searchEverything:remote.index}));
vi.mock('../../../src/data',async original=>({
  ...await original<typeof import('../../../src/data')>(),
  getApi:()=>({getProject:remote.project,getSettings:async()=>({}),searchCards:async()=>[]}),
}));
vi.mock('../../../src/data/hooks',()=>({
  useHome:()=>({data:{projects:remote.paths,due:0}}),useProjects:()=>({data:remote.paths}),useSubjects:()=>({data:[]}),
  useSettings:()=>({data:undefined}),useAtlas:()=>({data:{concepts:[]}}),
}));
vi.mock('../../../src/data/money/queries',()=>({useMoneySnapshot:()=>({data:remote.money})}));

const wave13=['actionBar','fileIntake','moneyWorkspace','moneyTerms','moneyEvidence','actionBarAgents','moneyWidgetProposals'];
const flags=(on:boolean)=>'universalSearch,money,moneyInvest,workflows,workflowHosts,customViews,'+
  wave13.map(name=>(on?'':'-')+name).join(',');
const path={id:'p',slug:'topology',title:'Topology',subject:{id:'s',name:'Maths'},current:{id:'c',title:'Open sets'}};
const detail={project:{...path,subjectId:'s'},checkpoints:[{id:'c',code:'open',title:'Open sets',ui:'now'}]};
const plan=blankPlan('Morning_review');
const later='2099-01-01T00:00:00Z',soon=new Date(Date.now()+600000).toISOString(),id=(n:number)=>'30000000-0000-4000-8000-00000000000'+n;
const task={task_ref:'test-task',participant_ref:'test-main',retention_until:later,title:'Coursework'};
const bindings=(['codex','claude_code'] as const).map((provider,n)=>({binding:id(n+1),provider,task:task.task_ref,workspace:'study-workspace',
  installation:'test-installation',verified:'2026-12-16T14:10:00Z',expires:soon,lastPickup:null}));
// A workspace whose manual pickup was tested.
const manual=(host:typeof bindings[number])=>({owner:remote.owner,binding_id:host.binding,provider:host.provider,installation_ref:host.installation,
  workspace_ref:host.workspace,host_task_ref:'host-task',task_ref:host.task,generation:1,participant_epoch:1,wire_mode:'manual',pickup:'manual',
  request_id:id(5),receipt_id:id(6),cancelled_epoch:1,verified_at:new Date().toISOString(),binding_expires:soon,expires_at:soon,paused:false,
  next_at:null,last_pickup:null,heartbeat_until:null});
let hosts:typeof bindings,sent:string[],root:Root,host:HTMLElement,client:QueryClient;
const pick=vi.fn(),opened=vi.fn(),network=vi.fn();
const writes=['workflow_start','workflow_start_inputs','workflow_publish','action_bar_send','workflow_set_enabled'];
const called=(names:string[])=>remote.rpc.mock.calls.filter(([name])=>names.includes(name));

const field=()=>host.querySelector<HTMLInputElement>('[role=combobox]')!;
const button=(label:string)=>[...host.querySelectorAll('button')].find(el=>el.textContent===label);
const settle=()=>act(async()=>{await vi.dynamicImportSettled();});
const press=(label:string,times=1)=>act(async()=>{
  const el=button(label);if(!el)throw Error('No button '+label+' in '+host.textContent);
  for(let n=0;n<times;n++)el.click();
});
const key=(init:KeyboardEventInit)=>act(async()=>{
  field().dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
});
async function type(value:string){
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(field(),value);
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
}
// The bar runs in live mode, so its workspace and routine reads are real. The local stores are the in-memory ones.
const live=<T extends object>(api:T):T=>Object.assign(api,{mode:'live'});
function stores(){
  setStudyApiForTests(live(createDemoStudyApi()));setPresetApiForTests(live(createDemoPresetApi()));
  setQuickCaptureApiForTests(live(createDemoQuickCaptureApi()));setTaskApiForTests(live(createDemoTaskApi()));
}
const flagsOn=(on:boolean)=>history.replaceState({},'','/?demo=0&flags='+flags(on));
async function open(initial?:SearchSnapshot){
  await act(async()=>root.unmount());root=createRoot(host);
  await act(async()=>root.render(<QueryClientProvider client={client}><SearchSheet onPick={pick} initial={initial}/></QueryClientProvider>));
}
async function ask(query:string){await open();await type(query);await settle();}

beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',network);
  vi.spyOn(window,'open').mockImplementation((...args)=>{opened(...args);return null;});
  vi.spyOn(document,'hidden','get').mockReturnValue(false);
  localStorage.clear();sessionStorage.clear();flagsOn(true);publishAuth({id:remote.owner});
  stores();
  remote.paths=[path];remote.money=undefined;hosts=[];sent=[];
  remote.project.mockResolvedValue(detail);remote.index.mockResolvedValue([]);
  remote.rpc.mockImplementation(async(name:string,args:Record<string,unknown>)=>{
    sent.push(JSON.stringify([name,args]));
    const data:Record<string,unknown>={
      workflow_task_contexts:[task],workflow_saved:[{plan,enabled:false}],workflow_run_views:[],workflow_start_inputs:id(9),
      workflow_phone_context:{browser_session_ref:id(8),participant_ref:'test-main',generation:1,expires_at:later},
      action_bar_hosts:hosts,action_bar_send:args?.p_id,action_bar_pickup_status:hosts.map(manual),widget_versions:[],
      action_bar_receipt:args?.p_id&&!args.p_cancel?{id:args.p_id,binding:id(1),task:task.task_ref,provider:'codex',revision:called(['action_bar_send'])[0]?.[1].p_revision,
        epoch:0,expires:soon,candidate:id(7),text:called(['action_bar_send'])[0]?.[1].p_text,purpose:'plan',reason:null,late:false,status:'Queued',reply:null}:null,
    };
    return {data:data[name]??null,error:null};
  });
  host=document.createElement('div');document.body.append(host);root=createRoot(host);client=new QueryClient();
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();client.clear();publishAuth(null);
  setStudyApiForTests(null);setPresetApiForTests(null);setQuickCaptureApiForTests(null);setTaskApiForTests(null);
  history.replaceState({},'','/');vi.restoreAllMocks();vi.resetAllMocks();vi.unstubAllGlobals();
});

describe.each([false,true])('with the wave 13 flags on: %s',on=>{
  beforeEach(()=>flagsOn(on));
  it('writes, sends and opens nothing while the owner types, composes or moves through the results',async()=>{
    const effects=[vi.spyOn(getStudyApi(),'startStudyEntry'),vi.spyOn(getTaskApi(),'createTask'),vi.spyOn(getQuickCaptureApi(),'save')];
    await open();
    for(const query of ['focus for 25 minutes on topology','note read section 2','task buy paper','/timer 25','/task buy paper',
      'run morning review','buy milk','send the weekly plan','https://example.org']){
      for(let end=1;end<=query.length;end+=4)await type(query.slice(0,end));
      await type(query);
      // Today's bar runs a selected command on Enter. The new one leaves every write to its own button.
      if(on)await key({key:'Enter',isComposing:true});
      if(on&&query!=='https://example.org')await key({key:'Enter'});
      await key({key:'ArrowDown'});await key({key:'ArrowUp'});
    }
    await settle();
    for(const effect of effects)expect(effect).not.toHaveBeenCalled();
    expect(called(writes)).toEqual([]);expect(opened).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();expect(network).not.toHaveBeenCalled();
  });
  it('sends no private phrase to the owner index, a workspace or a log',async()=>{
    remote.money=buildMoneyPersona();hosts=bindings;
    const logs=(['log','info','warn','error','debug'] as const).map(level=>vi.spyOn(console,level).mockImplementation(()=>undefined));
    const secrets=['can I afford 731904 headphones','last paid to Quillfeather','balance in Quillfeather','/log 731904 Quillfeather'];
    if(on)secrets.push('note Quillfeather 731904','task Quillfeather 731904','Quillfeather balance widget');
    for(const query of secrets){await ask(query);await key({key:'Enter',ctrlKey:true});}
    const gone=JSON.stringify([sent,remote.index.mock.calls,network.mock.calls,opened.mock.calls,logs.flatMap(log=>log.mock.calls),
      location.href,history.state,{...localStorage},{...sessionStorage}]);
    expect(gone).not.toMatch(/Quillfeather|731904/);expect(called(writes)).toEqual([]);
  });
  it('opens the same path from the same words',async()=>{
    remote.index.mockResolvedValue([{kind:'project',ref_id:'p',title:'Topology',snippet:'',url:'/p/topology',host:null,score:.9}]);
    await ask('Topology');
    if(on)await press('Open checkpoint');
    else await key({key:'Enter'});
    expect(pick.mock.calls[0][0].to).toBe(on?'/p/topology/cp/open':'/p/topology');
  });
});

/** The three local requests, each with one activation after the text. */
async function localJourney(){
  const start=vi.spyOn(getStudyApi(),'startStudyEntry'),save=vi.spyOn(getQuickCaptureApi(),'save');
  await ask('Topology');const found=host.querySelector('.bar-action-card')!.textContent;
  await ask('focus for 25 minutes on topology');const card=host.querySelector('.bar-action-card')!.textContent;
  await press('Start & open',2);
  const timer=await getStudyApi().activeStudyEntry();
  await ask('note read section 2');await press('Save note',2);
  return {found,card,starts:start.mock.calls.length,saves:save.mock.calls.length,
    timer:{path:timer?.projectId,checkpoint:timer?.checkpointId,minutes:(timer?.config as {focus_minutes?:number}).focus_minutes},
    captures:(await getQuickCaptureApi().listOpen()).items.map(item=>item.body),
    receipt:host.querySelector('.bar-verbatim')?.textContent,to:pick.mock.calls.map(call=>call[0].to)};
}
it.each(['connected','disconnected','failing'])('starts one linked timer and keeps one capture with both providers %s',async state=>{
  if(state==='connected')hosts=bindings;
  if(state==='failing')remote.rpc.mockRejectedValue(Error('unavailable'));
  expect(await localJourney()).toEqual({found:'Best matchOn deviceTopologyOpen setsOpen pathOpen checkpoint',
    card:'Suggested actionOn deviceTopologyOpen setsStart a 25-minute timerOpen Open setsOpen onlyStart & open',
    starts:1,saves:1,timer:{path:'p',checkpoint:'c',minutes:25},captures:['read section 2'],receipt:'read section 2',
    to:['/p/topology/cp/open']});
  expect(called(writes)).toEqual([]);
});

it('sends only the text the owner edited in the request, and only from its button',async()=>{
  hosts=bindings.slice(0,1);
  await ask('plan a calm evening of topology');await key({key:'Enter'});await settle();
  await press('Ask a workspace');
  const box=document.querySelector<HTMLTextAreaElement>('textarea')!;
  expect(box.value).toBe('');expect(called(['action_bar_send'])).toEqual([]);
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(box,'Plan one hour on open sets.');
    box.dispatchEvent(new Event('input',{bubbles:true}));
  });
  expect(called(['action_bar_send'])).toEqual([]);
  await act(async()=>[...document.querySelectorAll('button')].find(el=>el.textContent==='Send request')!.click());
  expect(called(writes)).toEqual([['action_bar_send',expect.objectContaining({p_binding:id(1),p_purpose:'plan',p_text:'Plan one hour on open sets.'})]]);
  expect(sent.join()).not.toContain('calm evening');
});
it('offers Settings instead of a request when no workspace is connected',async()=>{
  await ask('plan a calm evening of topology');await key({key:'Enter'});await settle();
  await press('Connect a workspace');
  expect(pick.mock.calls[0][0].to).toBe('/settings?section=integrations');expect(called(writes)).toEqual([]);
});
it('keeps the ordinary destination when no approved view answers',async()=>{
  await ask('how much did I study this week');
  await press('Open study time');expect(pick.mock.calls[0][0].to).toBe('/insights?range=7');
  expect(sent.join()).not.toContain('how much');
});
it('starts one run after its review and returns to the same run',async()=>{
  await ask('run morning review');
  await act(async()=>{await vi.waitFor(()=>expect(button('Use saved routine — Morning review v1')).toBeTruthy());});
  await press('Use saved routine — Morning review v1');expect(called(writes)).toEqual([]);
  const ready=host.querySelector('select')!;
  await act(async()=>{ready.value='true';ready.dispatchEvent(new Event('change',{bubbles:true}));});
  await press('Start one run',2);
  expect(called(writes)).toEqual([['workflow_start_inputs',expect.objectContaining({p_plan:'Morning_review',p_inputs:{ready:true}})]]);
  expect(pick.mock.calls.map(call=>call[0].to)).toEqual([runPath(task.task_ref,id(9))]);
  expect(sent.join()).not.toContain('run morning review');
  // Another account never sees the receipt.
  expect(priorRun(remote.owner)).toBe(runPath(task.task_ref,id(9)));expect(priorRun('other')).toBeNull();
});
it('buys nothing: a shopping request only opens the workflow review',async()=>{
  await ask('buy milk from Fictional Market');
  expect(host.textContent).toContain('Lemma can prepare a cart for you to review. What would you like?');
  await key({key:'Enter'});await press('Review in Workflows');
  expect(pick.mock.calls.map(call=>call[0].to)).toEqual(['/life?section=workflows']);
  expect(called(writes)).toEqual([]);expect(opened).not.toHaveBeenCalled();
});

it('refuses a stale link, on an open card and on the one that Back restores',async()=>{
  await ask('Open Topology');
  remote.project.mockResolvedValue({...detail,checkpoints:[{...detail.checkpoints[0],id:'other',code:'new'}]});
  await press('Open checkpoint');
  expect(host.textContent).toContain('That path was renamed or removed');expect(pick).not.toHaveBeenCalled();
  remote.project.mockResolvedValue(detail);
  await ask('Open Topology');await press('Open checkpoint');
  const saved=pick.mock.calls[0][1] as SearchSnapshot;pick.mockClear();
  remote.project.mockRejectedValue(new LemmaError('not_found','gone'));
  await open(saved);await settle();
  expect(field().value).toBe('Open Topology');expect(button('Open checkpoint')).toBeUndefined();
  expect(host.textContent).toContain('That path was renamed or removed');expect(pick).not.toHaveBeenCalled();
});
it('drops the draft, the card and the workspace request when the session ends',async()=>{
  hosts=bindings;
  await ask('note a line of my own');expect(host.querySelector('textarea')).toBeTruthy();
  const save=vi.spyOn(getQuickCaptureApi(),'save');
  await act(async()=>publishAuth(null));
  expect(save).not.toHaveBeenCalled();expect(called(writes)).toEqual([]);
  await open();expect(host.textContent).not.toContain('a line of my own');
  await ask('run morning review');expect(button('Use saved routine — Morning review v1')).toBeUndefined();
});
