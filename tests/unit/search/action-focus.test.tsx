import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {getStudyApi,setStudyApiForTests} from '../../../src/data/study';
import {getPresetApi,setPresetApiForTests} from '../../../src/data/presets';
import {LemmaError} from '../../../src/data/api';
import type {ProjectDetail,ProjectSummary} from '../../../src/data/types';
import {createActionRequest,matchAction} from '../../../src/features/search/actionRegistry';
import {startTimer} from '../../../src/features/search/commands/startTimer';
import {ActionCard} from '../../../src/features/search/ActionCard';

vi.mock('../../../src/app/v7/focus',async original=>({
  ...await original<typeof import('../../../src/app/v7/focus')>(),
  useActiveFocus:()=>({entry:null,remember:vi.fn()}),
}));
const path={id:'p',title:'Topology',slug:'topology',subject:{id:'s',name:'Maths'},current:{title:'Open sets'}} as ProjectSummary;
const checkpoint={id:'c',title:'Open sets',code:'open',ui:'now'};
const detail={project:{...path,subjectId:'s'},checkpoints:[checkpoint]} as unknown as ProjectDetail;
const options={session:'demo',scope:'all',revision:1} as const;
let root:Root,host:HTMLElement;
const navigate=vi.fn(),read=vi.fn();
const timer=(minutes=25)=>startTimer({invocationId:'one',minutes,intent:'Analysis',assertCurrent:()=>{}});
async function show(raw='start 25 min timer and let’s study topology',paths=[path]) {
  const request=createActionRequest(matchAction(raw,options)!,{...options,current:()=>options},{paths,read});
  const result=await request.resolve();
  if(!result)throw Error('No result');
  await act(async()=>root.render(<ActionCard proposal={{request,result}} navigate={navigate}/>));
}
async function press(label:string,twice=false) {
  const button=[...host.querySelectorAll('button')].find(b=>b.textContent===label)!;
  await act(async()=>{button.click();if(twice)button.click();});
}
beforeEach(()=>{
  localStorage.clear();sessionStorage.clear();history.replaceState({},'','/?demo=1&flags=universalSearch,actionBar');
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  setStudyApiForTests(createDemoStudyApi());read.mockResolvedValue(detail);
});
afterEach(async()=>{
  await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.resetAllMocks();
  setStudyApiForTests(null);setPresetApiForTests(null);
});

it.each([1,480])('starts one linked %i minute timer on double tap and archives its preset',async minutes=>{
  const study=getStudyApi(),start=vi.spyOn(study,'startStudyEntry');
  await show('focus for '+minutes+' minutes on topology');
  await press('Start & open',true);
  const actual=await study.activeStudyEntry();
  expect(start).toHaveBeenCalledOnce();expect(actual).toMatchObject({projectId:'p',checkpointId:'c',subjectId:'s',
    config:{focus_minutes:minutes},status:'running'});
  expect((await getPresetApi().getPreset(actual!.presetId!))?.archivedAt).toBeTruthy();
  expect(navigate).toHaveBeenCalledOnce();
  expect(navigate.mock.calls[0][0]).toBe('/p/topology/cp/open');
});
it.each([0,481,1.5])('rejects %i before any timer write',async minutes=>{
  await expect(timer(minutes)).rejects.toThrow('Timers run from 1 to 480 minutes.');
  expect(await getStudyApi().activeStudyEntry()).toBeNull();
});
it('opens without a timer and refuses a changed checkpoint before starting',async()=>{
  await show();await press('Open only');
  expect(navigate).toHaveBeenCalledOnce();expect(await getStudyApi().activeStudyEntry()).toBeNull();
  read.mockResolvedValue({...detail,checkpoints:[{...checkpoint,id:'replacement'}]});
  await press('Start & open');
  expect(host.textContent).toContain('That path was renamed or removed');
  expect(await getStudyApi().activeStudyEntry()).toBeNull();
});
it('starts a timer without a subject on a path that has none',async()=>{
  // As a live account returns them: 'unassigned' in the list, an empty id in the detail.
  read.mockResolvedValue({...detail,project:{...detail.project,subjectId:''}});
  const start=vi.spyOn(getStudyApi(),'startStudyEntry');
  await show(undefined,[{...path,subject:{id:'unassigned',name:'Unassigned'}} as ProjectSummary]);
  await press('Start & open');
  expect(start.mock.calls[0][0]).toMatchObject({projectId:'p',subjectId:null,checkpointId:'c'});
  expect(await getStudyApi().activeStudyEntry()).toMatchObject({subjectId:null,status:'running'});
});
it('says that a connection is missing, not that the path is gone, when a read fails before the start',async()=>{
  await show();
  read.mockRejectedValue(new LemmaError('server','busy'));
  await press('Start & open');
  expect(host.textContent).toContain('This needs a connection.');
  expect(host.textContent).not.toContain('renamed or removed');
  expect(await getStudyApi().activeStudyEntry()).toBeNull();
});
it('keeps an existing timer and offers both independent destinations',async()=>{
  await timer();const active=await getStudyApi().activeStudyEntry();
  await show();await press('Start & open');
  expect(host.textContent).toContain('A timer is already running');
  await press('Resume current');expect(navigate.mock.calls[0][0]).toBe('/focus');
  await press('Open without timer');expect(navigate.mock.calls[1][0]).toBe('/p/topology/cp/open');
  expect(await getStudyApi().activeStudyEntry()).toEqual(active);
});
it('checks the one-use preset after a lost response and retries only navigation',async()=>{
  const study=getStudyApi(),start=study.startStudyEntry.bind(study);
  const calls=vi.spyOn(study,'startStudyEntry').mockImplementation(async value=>{
    await start(value);throw Error('lost');
  });
  navigate.mockRejectedValueOnce(Error('route'));
  await show();await press('Start & open',true);
  expect(host.textContent).toContain('Timer is running. Could not open Open sets.');
  const active=await study.activeStudyEntry();expect(active).toBeTruthy();
  await press('Retry opening');
  expect(calls).toHaveBeenCalledOnce();expect(navigate).toHaveBeenCalledTimes(2);
  expect(await study.activeStudyEntry()).toEqual(active);
});
it('checks again without another start after both write and read responses are lost',async()=>{
  const study=getStudyApi(),start=study.startStudyEntry.bind(study);
  const calls=vi.spyOn(study,'startStudyEntry').mockImplementation(async value=>{
    await start(value);vi.spyOn(study,'activeStudyEntry').mockRejectedValueOnce(Error('offline'));throw Error('lost');
  });
  await show();await press('Start & open');expect(navigate).not.toHaveBeenCalled();
  await press('Check timer');
  expect(calls).toHaveBeenCalledOnce();expect(navigate).toHaveBeenCalledOnce();
  expect(await study.activeStudyEntry()).toBeTruthy();
});
it('deletes a rejected preset and refuses to undo another version',async()=>{
  const study=getStudyApi(),deleted=vi.spyOn(getPresetApi(),'deletePreset');
  vi.spyOn(study,'startStudyEntry').mockRejectedValueOnce(Error('rejected'));
  await expect(timer()).rejects.toThrow('did not start');expect(deleted).toHaveBeenCalledOnce();
  const result=await timer();if(result.kind!=='started')throw Error('missing receipt');
  await study.pauseStudyEntry(result.record.id,result.record.version,new Date(Date.now()+1_000).toISOString());
  await expect(result.undo()).rejects.toThrow('changed');
  expect((await study.activeStudyEntry())?.status).toBe('paused');
});
