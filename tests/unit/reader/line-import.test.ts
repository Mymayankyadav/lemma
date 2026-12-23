// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const state=vi.hoisted(()=>({owner:'owner-a',session:'session-a',generation:0,mode:'live',profile:'default',enabled:true}));
vi.mock('../../../src/data/authBoundary',()=>({authOwner:()=>state.owner,authSignedOut:()=>!state.owner,
  authGeneration:()=>state.generation,onAccountChange:()=>()=>{}}));
vi.mock('../../../src/data/deviceSession',()=>({readDeviceSession:()=>state.session?{ownerId:state.owner,sessionId:state.session}:null,
  subscribeDeviceSession:()=>()=>{}}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>state.mode,getDemoProfile:()=>state.profile}));
vi.mock('../../../src/flags',()=>({isFlagOn:()=>state.enabled}));
import {stageLibrary,takeLibraryStage} from '../../../src/features/reader/library/lineImport';

const file=()=>new File(['local document'],'notes.pdf',{type:'application/pdf'});
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
  Object.assign(state,{owner:'owner-a',session:'session-a',mode:'live',profile:'default',enabled:true});state.generation++;});
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();});

it('carries one file in memory and only an opaque one-use key in navigation',()=>{
  const picked=file(),route=stageLibrary(picked,'/p/real%20analysis?tab=sources');
  expect(route.to).toBe('/read');expect(Object.keys(route.state)).toEqual(['lineBook']);
  expect(JSON.stringify(route)).not.toContain('notes.pdf');
  const staged=takeLibraryStage(route.state.lineBook)!;
  expect(staged.file).toBe(picked);expect(staged.pathSlug).toBe('real analysis');expect(staged.current()).toBe(true);
  expect(takeLibraryStage(route.state.lineBook)).toBeNull();
});
it('does not transfer to another owner or a replacement sign-in',()=>{
  const route=stageLibrary(file(),'/');state.owner='owner-b';expect(takeLibraryStage(route.state.lineBook)).toBeNull();
  state.owner='owner-a';const second=takeLibraryStage(stageLibrary(file(),'/').state.lineBook)!;
  state.session='session-b';expect(second.current()).toBe(false);
});
it('does not become current again after the same owner returns',()=>{
  const staged=takeLibraryStage(stageLibrary(file(),'/').state.lineBook)!;
  state.generation++;expect(staged.current()).toBe(false);
});
it('expires both an unclaimed file and a file already shown in the import sheet',()=>{
  const staged=takeLibraryStage(stageLibrary(file(),'/').state.lineBook)!;
  vi.setSystemTime(Date.now()+120_000);expect(staged.current()).toBe(false);
  const route=stageLibrary(file(),'/');vi.advanceTimersByTime(120_000);
  expect(takeLibraryStage(route.state.lineBook)).toBeNull();
});
it('replacing a picked file invalidates the previous import',()=>{
  const staged=takeLibraryStage(stageLibrary(file(),'/').state.lineBook)!;
  const newer=stageLibrary(file(),'/');expect(staged.current()).toBe(false);
  expect(takeLibraryStage(newer.state.lineBook)).not.toBeNull();
});
it('keeps demo profiles separate and ignores external or malformed source paths',()=>{
  state.mode='demo';const staged=takeLibraryStage(stageLibrary(file(),'https://elsewhere.invalid/p/secret').state.lineBook)!;
  expect(staged.pathSlug).toBeNull();state.profile='stress';expect(staged.current()).toBe(false);
  expect(takeLibraryStage(stageLibrary(file(),'/p/%zz').state.lineBook)?.pathSlug).toBeNull();
});
it('keeps the existing upload bounds and disabled-feature behavior',()=>{
  expect(()=>stageLibrary(new File([],'empty.pdf'),'/')).toThrow('empty');
  expect(()=>stageLibrary(new File(['x'],'photo.png',{type:'image/png'}),'/')).toThrow('Choose a PDF');
  const large=file();Object.defineProperty(large,'size',{value:50*1024*1024+1});
  expect(()=>stageLibrary(large,'/')).toThrow('50 MB');
  state.enabled=false;expect(()=>stageLibrary(file(),'/')).toThrow('Open Library');
});
