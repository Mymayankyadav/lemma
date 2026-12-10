import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {useDraft} from '../../../src/features/tutor/DemoCheckpointTutor';
import {authGeneration,publishAuth} from '../../../src/data/authBoundary';
import {readTutorDraft,rememberTutorDraftWrite,writeTutorLocal} from '../../../src/data/tutor/local-storage';

vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live',getDemoProfile:()=> 'default'}));
let root:Root,host:HTMLElement,draft:ReturnType<typeof useDraft>,paused:boolean;
const waiting:Array<()=>void>=[];
const key='lemma.tutor.draft:'+JSON.stringify(['receipt-owner','path','cp'])+':question';
const scope=()=>({ownerId:'receipt-owner',generation:authGeneration()});
function Composer(){draft=useDraft(key,true);return <output>{draft.text}</output>;}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();sessionStorage.clear();publishAuth(null);publishAuth({id:'receipt-owner'});paused=false;waiting.length=0;
 vi.stubGlobal('navigator',{locks:{request:(_key:string,run:()=>unknown)=>new Promise((resolve,reject)=>{
  const execute=()=>{try{resolve(run());}catch(error){reject(error);}};
  if(paused)waiting.push(execute);else execute();
 })}});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{paused=false;while(waiting.length)waiting.shift()!();await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();publishAuth(null);});

it('BUG2103 the open composer receipt never promotes an older closed peer journal',async()=>{
 writeTutorLocal(scope(),key,'Newer peer answer');
 await act(async()=>root.render(<Composer/>));
 const journal=rememberTutorDraftWrite(scope(),key,'Original answer','Closing edit');
 await act(async()=>draft.clearIfUnchanged('Newer peer answer',undefined,{keepEditor:true}));
 expect(localStorage.getItem(key)).toBeNull();
 expect(readTutorDraft(key)).toBeNull();
 expect(JSON.parse(localStorage.getItem(journal)!)).toMatchObject({value:'Closing edit',superseded:true});
});

it('BUG2103 a close writer queued behind the peer receipt cannot revive its superseded edit',async()=>{
 writeTutorLocal(scope(),key,'Original answer');
 await act(async()=>root.render(<Composer/>));
 await act(async()=>{await draft.change('Closing edit',true);});
 writeTutorLocal(scope(),key,'Newer peer answer');
 paused=true;
 const receipt=draft.clearIfUnchanged('Newer peer answer',undefined,{keepEditor:true});
 const writing=draft.flush(true);
 expect(waiting).toHaveLength(2);
 await act(async()=>{waiting.shift()!();await receipt;});
 await act(async()=>{waiting.shift()!();await writing;});
 expect(localStorage.getItem(key)).toBeNull();
 expect(readTutorDraft(key)).toBeNull();
 expect(Object.keys(localStorage).filter(name=>name.startsWith(key+':pending-write:')).map(name=>JSON.parse(localStorage.getItem(name)!)))
  .toEqual([expect.objectContaining({value:'Closing edit',superseded:true})]);
});
