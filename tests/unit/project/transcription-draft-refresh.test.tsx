import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {focusManager,QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,expect,it,vi} from 'vitest';
import {SourceTranscriptionView} from '../../../src/features/project/SourceTranscriptionView';
import type {Source} from '../../../src/data/types';
const remote=vi.hoisted(()=>({body:'Original text',reads:0,writes:0}));
vi.mock('../../../src/data/index',()=>({getApi:()=>({
 getSourcePage:async()=>{remote.reads++;return {sourceId:'s',page:1,body:remote.body,transcribedBy:'claude',confidence:'high'}},
 getSourcePdfUrl:async()=>null,
 updateSourcePage:async(_source:string,_page:number,patch:{body:string})=>{remote.body=patch.body;remote.writes++;return {}},
})}));
async function until(fn:()=>void){await vi.waitFor(async()=>{await act(async()=>{await new Promise(r=>setTimeout(r,10))});fn()},{timeout:5000})}
const source:Source={id:'s',projectId:'p',short:'notes',title:'Synthetic notes',filename:'notes.pdf',pageCount:1,status:'ready',hasText:true,outline:[],createdAt:'2026-12-01T00:00:00Z'};
afterEach(()=>{focusManager.setFocused(undefined);vi.restoreAllMocks();vi.unstubAllGlobals()});
it.each([
 ['unchanged while editing',true,false], ['changed while reading',false,true], ['changed while editing',true,true], ['accept saved text',true,true], ['keep local changes',true,true], ['saved text cleared',true,true],
])('%s on ordinary focus refetch',async(_case,editing,changed)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',()=>{throw Error('local-only fixture')});
 remote.body='Original text';remote.reads=0;remote.writes=0;focusManager.setFocused(true);
 let now=Date.now();vi.spyOn(Date,'now').mockImplementation(()=>now);
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 const button=(label:string)=>Array.from(host.querySelectorAll('button')).find(x=>x.textContent?.trim()===label)!;
 const dirty=vi.fn();
 try{
  await act(async()=>root.render(<QueryClientProvider client={client}><SourceTranscriptionView source={source} stat={{sourceId:'s',transcribed:1,needsCheck:0}} initiallyOpen onDirtyChange={dirty}/></QueryClientProvider>));
  await until(()=>expect(button('Edit page')).toBeDefined());
  if(editing){
   await act(async()=>button('Edit page').click());
   const field=host.querySelector('textarea')!;
   await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field,'My unsaved correction');field.dispatchEvent(new Event('input',{bubbles:true}))});
   expect(dirty).toHaveBeenLastCalledWith(true);
  }
  const before=remote.reads;now+=31_000;focusManager.setFocused(false);
  if(changed)remote.body=_case==='saved text cleared'?'':'Subsequent teacher correction';
  await act(async()=>{focusManager.setFocused(true)});
  await until(()=>expect(remote.reads).toBeGreaterThan(before));
  await until(()=>expect(client.getQueryData<{body:string}>(['source-transcript-page','s',1])?.body).toBe(remote.body));
  const field=host.querySelector('textarea');console.log(_case,JSON.stringify({reads:remote.reads,field:field?.value??null,dirty:dirty.mock.lastCall,display:host.textContent?.includes(remote.body)}));
  if(editing){expect(field?.value).toBe('My unsaved correction');expect(dirty).toHaveBeenLastCalledWith(true)}
  else expect(host.textContent).toContain(remote.body);
  if(editing&&changed){
   expect(button('Save page').disabled).toBe(true);
   expect(host.querySelector('[role="status"]')?.textContent).toContain('changed');
   expect(remote.writes).toBe(0);
   if(_case==='accept saved text'){
    await act(async()=>button('Use saved text').click());
    expect(host.querySelector('textarea')?.value).toBe(remote.body);
    expect(dirty).toHaveBeenLastCalledWith(false);
   }else if(_case==='keep local changes'){
    await act(async()=>button('Keep my edits').click());
    expect(button('Save page').disabled).toBe(false);
    await act(async()=>button('Save page').click());
    await until(()=>expect(button('Edit page')).toBeDefined());
    expect(remote.body).toBe('My unsaved correction');expect(remote.writes).toBe(1);
   }
  }
 }finally{await act(async()=>root.unmount());host.remove();client.clear()}
});
