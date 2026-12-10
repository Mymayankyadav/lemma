import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {useDraft} from '../../../src/features/tutor/DemoCheckpointTutor';
import {authGeneration,publishAuth} from '../../../src/data/authBoundary';
import {readTutorDraft,rememberTutorDraftWrite,writeTutorLocal} from '../../../src/data/tutor/local-storage';
import {openLiveManualTutor} from '../../../src/data/tutor/live-manual';
import {confirmedInkAnswers} from '../../../src/data/tutor/ink-storage';

vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live',getDemoProfile:()=> 'default'}));
const rpc=vi.hoisted(()=>vi.fn());
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({rpc})}));
let root:Root,host:HTMLElement,draft:ReturnType<typeof useDraft>,paused:boolean;
const waiting:Array<()=>void>=[];
const key='lemma.tutor.draft:'+JSON.stringify(['receipt-owner','path','cp'])+':question';
const scope=()=>({ownerId:'receipt-owner',generation:authGeneration()});
function Composer({draftKey=key}:{draftKey?:string}){draft=useDraft(draftKey,true);return <output>{draft.text}</output>;}
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 localStorage.clear();sessionStorage.clear();publishAuth(null);publishAuth({id:'receipt-owner'});paused=false;waiting.length=0;rpc.mockReset();
 vi.stubGlobal('navigator',{locks:{request:(_key:string,run:()=>unknown)=>new Promise((resolve,reject)=>{
  const execute=()=>{try{resolve(run());}catch(error){reject(error);}};
  if(paused)waiting.push(execute);else execute();
 })}});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{paused=false;while(waiting.length)waiting.shift()!();await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();publishAuth(null);});

it.each(['attached-local','source'])('BUG2103 repeated image confirmation does not retire later %s drafts',async field=>{
 const draftKey=key.replace(':question',':'+field),operationId='retained-image-receipt';
 const source={kind:'source' as const,refId:'book',page:2,version:'1',excerpt:'The same source passage'};
 const passage=field==='source'?JSON.stringify(source):'The same local passage';
 const answer={question:'Confirmed proof',selectedContext:[source],localExcerpt:{kind:'local-excerpt' as const,text:'The same local passage'},
  attachments:[{id:'11111111-1111-4111-8111-111111111111',kind:'photo' as const,mimeType:'image/png' as const}]};
 writeTutorLocal(scope(),draftKey,passage);
 await act(async()=>root.render(<Composer draftKey={draftKey}/>));
 const api=openLiveManualTutor({...scope(),pathId:'path',checkpointId:'cp'});
 rpc.mockResolvedValueOnce({data:null,error:{code:'',message:'Failed to fetch'},status:0});
 await expect(api.submit(operationId,answer,0)).rejects.toThrow('confirm');
 rpc.mockImplementation(async(name,args)=>({data:name==='tutor_thread_state'?
  {head:{threadId:'thread',lastSequence:1,pendingTurnId:null},turns:[],recoveredDrafts:[],canSubmit:true}:
  {operationId:args.p_command.operationId,status:'submitted'},error:null,status:200}));
 const reconcile=async()=>{
  const received=await api.resume(undefined,true);
  await act(async()=>{
   for(const receipt of received.reconciled??[])if(receipt.operation==='start'&&receipt.status==='submitted'){
    const text=field==='source'?receipt.source&&JSON.stringify(receipt.source):receipt.localExcerpt;
    if(text)await draft.clearIfUnchanged(text,undefined,{keepEditor:true});
   }
  });
  return received;
 };
 await reconcile();expect(localStorage.getItem(draftKey)).toBeNull();
 await act(async()=>{await draft.change(passage);});
 expect(localStorage.getItem(draftKey)).toBe(passage);
 // The image marker stays until canonical ink cleanup can retire its queue.
 const refreshed=await reconcile();
 expect(confirmedInkAnswers(refreshed)).toContainEqual(expect.objectContaining({operationId}));
 expect(localStorage.getItem(draftKey)).toBe(passage);
 await act(async()=>root.render(<Composer key="reopened" draftKey={draftKey}/>));
 expect(draft.text).toBe(passage);
 api.close();
});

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
