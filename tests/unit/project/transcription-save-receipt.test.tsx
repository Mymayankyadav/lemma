import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {SourceTranscriptionView} from '../../../src/features/project/SourceTranscriptionView';
import type {Source} from '../../../src/data/types';

const remote=vi.hoisted(()=>({
 bodies:{} as Record<string,string>,writes:[] as {sourceId:string;page:number;body?:string}[],
 pending:null as Promise<void>|null,
}));
vi.mock('../../../src/data/index',()=>({getApi:()=>({
 getSourcePage:async(sourceId:string,page:number)=>({sourceId,page,body:remote.bodies[sourceId+':'+page]??'',transcribedBy:'claude',confidence:'high'}),
 getSourcePdfUrl:async()=>null,
 updateSourcePage:async(sourceId:string,page:number,patch:{body?:string})=>{
  remote.writes.push({sourceId,page,...patch});
  if(patch.body!==undefined)remote.bodies[sourceId+':'+page]=patch.body;
  await remote.pending;return {};
 },
})}));
const source:Source={id:'s',projectId:'p',short:'notes',title:'Synthetic notes',filename:'notes.pdf',pageCount:2,status:'ready',hasText:true,outline:[],createdAt:'2026-12-01T00:00:00Z'};
let host:HTMLDivElement,root:Root,client:QueryClient;
const dirty=vi.fn();
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 remote.bodies={'s:1':'Original first page','s:2':'Original second page','other:1':'Another source'};
 remote.writes=[];remote.pending=null;dirty.mockClear();
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();client.clear();vi.restoreAllMocks();vi.unstubAllGlobals();});
async function until(check:()=>void){await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});check();},{timeout:5000});}
function button(label:string){return [...host.querySelectorAll('button')].find(b=>b.textContent?.trim()===label||b.getAttribute('aria-label')===label)!;}
async function press(label:string){expect(button(label)).toBeTruthy();await act(async()=>button(label).click());}
async function type(value:string){
 const field=host.querySelector('textarea')!;expect(field).toBeTruthy();
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));});
}
async function mount(current=source){
 await act(async()=>root.render(<QueryClientProvider client={client}><SourceTranscriptionView source={current} stat={{sourceId:current.id,transcribed:2,needsCheck:0}} initiallyOpen onDirtyChange={dirty}/></QueryClientProvider>));
 await until(()=>expect(button('Edit page')).toBeTruthy());
}

it.each([false,true])('acknowledges only submitted transcription text; later input=%s',async later=>{
 await mount();await press('Edit page');await type('Submitted correction');
 let release!:()=>void;remote.pending=new Promise<void>(resolve=>{release=resolve;});
 await press('Save page');await until(()=>expect(remote.writes).toHaveLength(1));
 if(later)await type('A newer unsaved correction');
 await act(async()=>release());
 await until(()=>expect(button('Save page')?.disabled??false).toBe(false));
 expect(remote.bodies['s:1']).toBe('Submitted correction');
 if(later){
  expect(host.querySelector('textarea')?.value).toBe('A newer unsaved correction');
  expect(dirty).toHaveBeenLastCalledWith(true);
  remote.pending=null;await press('Save page');
  await until(()=>expect(button('Edit page')).toBeTruthy());
  expect(remote.bodies['s:1']).toBe('A newer unsaved correction');
  expect(remote.writes).toHaveLength(2);
 }else{
  await until(()=>expect(host.querySelector('textarea')).toBeNull());
  expect(dirty).toHaveBeenLastCalledWith(false);
 }
});

it('does not close a different page editor when an earlier page save completes',async()=>{
 await mount();await press('Edit page');await type('Saved first-page correction');
 let release!:()=>void;remote.pending=new Promise<void>(resolve=>{release=resolve;});
 await press('Save page');await until(()=>expect(remote.writes).toHaveLength(1));
 await press('Next PDF page');await until(()=>expect(button('Edit page')).toBeTruthy());
 await press('Edit page');await type('Unsaved second-page correction');
 await act(async()=>release());
 await until(()=>expect(button('Save page').disabled).toBe(false));
 expect(host.querySelector('textarea')?.value).toBe('Unsaved second-page correction');
 expect(remote.bodies['s:1']).toBe('Saved first-page correction');
 expect(remote.bodies['s:2']).toBe('Original second page');
 expect(dirty).toHaveBeenLastCalledWith(true);
});

it('keeps a draft on a clamped same-page action and resets it on a real source change',async()=>{
 await mount();await press('Edit page');await type('Local correction');
 const page=host.querySelector<HTMLInputElement>('[aria-label="PDF page number"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(page,'0');page.dispatchEvent(new Event('input',{bubbles:true}));});
 expect(host.querySelector('textarea')?.value).toBe('Local correction');
 await mount({...source,id:'other',title:'Other notes'});
 expect(host.querySelector('textarea')).toBeNull();await press('Edit page');
 expect(host.querySelector('textarea')?.value).toBe('Another source');
 expect(dirty).toHaveBeenLastCalledWith(false);
});
