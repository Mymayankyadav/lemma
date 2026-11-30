import {afterEach,describe,expect,it,vi} from 'vitest';
import {authGeneration,authOwner,publishAuth} from '../../../src/data/authBoundary';
import {deferredApi} from '../../../src/data/deferredApi';
import type {DataMode,DemoProfile} from '../../../src/data/mode';

const fixtures=vi.hoisted(()=>({
 mode:'live' as DataMode,profile:'default' as DemoProfile,
 demoEntry:vi.fn(),demoStudy:vi.fn(),liveStudy:vi.fn(),
}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>fixtures.mode,getDemoProfile:()=>fixtures.profile}));
vi.mock('../../../src/data/demo/entry',()=>({demoAdapter:fixtures.demoEntry}));
vi.mock('../../../src/data/study/demo',()=>({createDemoStudyApi:fixtures.demoStudy}));
vi.mock('../../../src/data/study/live',()=>({createLiveStudyApi:fixtures.liveStudy}));

afterEach(()=>{fixtures.mode='live';fixtures.profile='default';publishAuth(null);});

describe('deferred data entries',()=>{
 it('shares the first-use adapter, maintains distinct demo profiles and initializes only when called',async()=>{
  const {getApi,getFirstCardDemoApi}=await import('../../../src/data');
  fixtures.demoEntry.mockImplementation(profile=>({async listProjects(){return [profile];}}));
  expect(getFirstCardDemoApi()).toBeNull();
  fixtures.mode='demo';
  const standard=getApi();
  expect(standard.mode).toBe('demo');
  expect(getFirstCardDemoApi()).toBeNull();
  fixtures.profile='first-use';
  const firstUse=getApi();
  expect(firstUse).toBe(getFirstCardDemoApi());
  expect(firstUse).not.toBe(standard);
  expect(fixtures.demoEntry).not.toHaveBeenCalled();
  await expect(standard.listProjects()).resolves.toEqual(['default']);
  await expect(Promise.all([firstUse.listProjects(),firstUse.listProjects()])).resolves.toEqual([['first-use'],['first-use']]);
  expect(fixtures.demoEntry.mock.calls).toEqual([['default'],['first-use']]);
 });

 it('does not initialize Study in the other mode or advertise native replay on demo',async()=>{
  const {getStudyApi,setStudyApiForTests}=await import('../../../src/data/study');
  setStudyApiForTests(null);
  fixtures.mode='demo';fixtures.profile='first-use';
  fixtures.demoStudy.mockReturnValue({async activeStudyEntry(){return null;}});
  const study=getStudyApi();
  expect(study).toBe(getStudyApi());
  expect(study.replayTimerAction).toBeUndefined();
  expect(fixtures.demoStudy).not.toHaveBeenCalled();
  await expect(study.activeStudyEntry()).resolves.toBeNull();
  expect(fixtures.demoStudy).toHaveBeenCalledExactlyOnceWith(true);
  expect(fixtures.liveStudy).not.toHaveBeenCalled();
 });

 it('retries a failed import, shares concurrent dispatch and preserves the method receiver',async()=>{
  const load=vi.fn<()=>Promise<{mode:'demo';read():Promise<string>}>>()
   .mockRejectedValueOnce(new Error('Network interrupted'))
   .mockResolvedValue({mode:'demo',async read(){return this.mode;}});
  const api=deferredApi('demo',load);
  expect(await Promise.resolve(api)).toBe(api);
  await expect(api.read()).rejects.toThrow('Network interrupted');
  await expect(Promise.all([api.read(),api.read()])).resolves.toEqual(['demo','demo']);
  expect(load).toHaveBeenCalledTimes(2);
 });

 it('drops an operation queued by the previous account before a new adapter finishes loading',async()=>{
  const read=vi.fn(async()=>authOwner());
  let ready!:(api:{mode:'live';read:typeof read})=>void;
  const adapter=new Promise<{mode:'live';read:typeof read}>(resolve=>{ready=resolve;});
  publishAuth({id:'owner-a'});
  const generation=authGeneration(),api=deferredApi('live',()=>adapter);
  const queued=api.read();
  publishAuth({id:'owner-b'});
  expect(authGeneration()).toBeGreaterThan(generation);
  ready({mode:'live',read});
  await expect(queued).rejects.toMatchObject({code:'auth'});
  expect(read).not.toHaveBeenCalled();
  await expect(api.read()).resolves.toBe('owner-b');
 });

 it('keeps methods stable and allows a failing-refresh replacement without loading the adapter',async()=>{
  const load=vi.fn(async()=>({mode:'demo' as const,async read(){return 'saved';}}));
  const api=deferredApi('demo',load);
  const replacement=vi.spyOn(api,'read').mockRejectedValueOnce(new Error('Refresh failed'));
  expect(api.read).toBe(api.read);
  await expect(api.read()).rejects.toThrow('Refresh failed');
  expect(load).not.toHaveBeenCalled();
  replacement.mockRestore();
  await expect(api.read()).resolves.toBe('saved');
  expect(load).toHaveBeenCalledTimes(1);
 });
});
