import {act,useState} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider,onlineManager} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {SourceTranscriptionView} from '../../../src/features/project/SourceTranscriptionView';
import {Sheet} from '../../../src/ui/v7/Sheet';
import type {Source} from '../../../src/data/types';

const remote=vi.hoisted(()=>({
 bodies:{} as Record<string,string>,writes:[] as {sourceId:string;page:number;body?:string}[],
 pending:null as Promise<void>|null,failReads:false,
}));
vi.mock('../../../src/data/index',()=>({getApi:()=>({
 getSourcePage:async(sourceId:string,page:number)=>{
  if(remote.failReads)throw new Error('Source refresh unavailable');
  return {sourceId,page,label:null,body:remote.bodies[sourceId+':'+page]??'',transcribedBy:'claude',confidence:'high'};
 },
 getSourcePdfUrl:async()=>null,
 updateSourcePage:async(sourceId:string,page:number,patch:{body?:string})=>{
  remote.writes.push({sourceId,page,...patch});
  if(patch.body!==undefined)remote.bodies[sourceId+':'+page]=patch.body;
  const saved={sourceId,page,label:null,body:remote.bodies[sourceId+':'+page]??'',transcribedBy:'claude',confidence:'high'};
  await remote.pending;return saved;
 },
})}));
const source:Source={id:'s',projectId:'p',short:'notes',title:'Synthetic notes',filename:'notes.pdf',pageCount:2,status:'ready',hasText:true,outline:[],createdAt:'2026-12-01T00:00:00Z'};
let host:HTMLDivElement,root:Root,client:QueryClient;
const dirty=vi.fn();
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);onlineManager.setOnline(true);
 remote.bodies={'s:1':'Original first page','s:2':'Original second page','other:1':'Another source'};
 remote.writes=[];remote.pending=null;remote.failReads=false;dirty.mockClear();
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();client.clear();onlineManager.setOnline(true);vi.restoreAllMocks();vi.unstubAllGlobals();});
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

function Reader(){
 const [open,setOpen]=useState(true),[isDirty,setIsDirty]=useState(false);
 return <Sheet open={open} title="Source reader" closeLabel="Close source" dirty={isDirty} onClose={()=>setOpen(false)}>
  <SourceTranscriptionView source={source} stat={{sourceId:source.id,transcribed:2,needsCheck:0}} initiallyOpen
   onDirtyChange={value=>{dirty(value);setIsDirty(value)}}/>
 </Sheet>;
}

it.each(['close','escape'])('guards %s when pending input returns to the original saved text',async dismissal=>{
 await act(async()=>root.render(<QueryClientProvider client={client}><Reader/></QueryClientProvider>));
 await until(()=>expect(button('Edit page')).toBeTruthy());
 await press('Edit page');await type('Submitted correction');
 let release!:()=>void;remote.pending=new Promise<void>(resolve=>{release=resolve;});
 await press('Save page');await until(()=>expect(remote.writes).toHaveLength(1));
 await type('Original first page');
 expect(dirty).toHaveBeenLastCalledWith(true);
 if(dismissal==='close')await press('Close source');
 else await act(async()=>host.querySelector('dialog')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
 expect(host.textContent).toContain('Discard changes?');
 expect(host.querySelector('textarea')?.value).toBe('Original first page');
 await press('Keep editing');await act(async()=>release());
 await until(()=>expect(button('Save page').disabled).toBe(false));
 expect(host.querySelector('textarea')?.value).toBe('Original first page');
 expect(dirty).toHaveBeenLastCalledWith(true);
});

it('uses the acknowledged transcription after a failed refresh until a successful read supersedes it',async()=>{
 await mount();await press('Edit page');await type('Committed correction');
 let release!:()=>void;remote.pending=new Promise<void>(resolve=>{release=resolve;});
 await press('Save page');await until(()=>expect(remote.writes).toHaveLength(1));
 await type('A later unsaved correction');remote.failReads=true;
 await act(async()=>release());
 await until(()=>expect(button('Save page').disabled).toBe(false));
 expect(client.getQueryState(['source-transcript-page','s',1])?.status).toBe('error');
 expect(host.querySelector('textarea')?.value).toBe('A later unsaved correction');
 expect(button('Use saved text')).toBeUndefined();
 expect(dirty).toHaveBeenLastCalledWith(true);
 expect(remote.writes).toHaveLength(1);

 remote.failReads=false;remote.bodies['s:1']='A newer remote correction';
 await act(async()=>client.invalidateQueries({queryKey:['source-transcript-page','s',1]}));
 await until(()=>expect(button('Use saved text')).toBeTruthy());
 expect(host.querySelector('textarea')?.value).toBe('A later unsaved correction');
 await press('Use saved text');
 expect(host.querySelector('textarea')?.value).toBe('A newer remote correction');
 remote.failReads=true;
 await act(async()=>client.invalidateQueries({queryKey:['source-transcript-page','s',1]}));
 expect(host.querySelector('textarea')?.value).toBe('A newer remote correction');
 expect(button('Use saved text')).toBeUndefined();
 expect(button('Save page').disabled).toBe(false);
 expect(remote.writes).toHaveLength(1);
});

it.each(['close','escape'])('guards %s after a committed save whose refresh pauses offline',async dismissal=>{
 await act(async()=>root.render(<QueryClientProvider client={client}><Reader/></QueryClientProvider>));
 await until(()=>expect(button('Edit page')).toBeTruthy());
 await press('Edit page');await type('Committed correction');
 let release!:()=>void;remote.pending=new Promise<void>(resolve=>{release=resolve;});
 await press('Save page');await until(()=>expect(remote.writes).toHaveLength(1));
 await type('Original first page');
 await act(async()=>{onlineManager.setOnline(false);release();});
 await until(()=>expect(button('Save page').disabled).toBe(false));
 const cached=client.getQueryState(['source-transcript-page','s',1]);
 expect(cached?.fetchStatus).toBe('paused');
 expect(cached?.data).toMatchObject({body:'Committed correction'});
 expect(host.querySelector('textarea')?.value).toBe('Original first page');
 expect(dirty).toHaveBeenLastCalledWith(true);
 if(dismissal==='close')await press('Close source');
 else await act(async()=>host.querySelector('dialog')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
 expect(host.textContent).toContain('Discard changes?');
 expect(host.querySelector('textarea')?.value).toBe('Original first page');
 await press('Keep editing');
 await act(async()=>onlineManager.setOnline(true));
 await until(()=>expect(client.getQueryState(['source-transcript-page','s',1])?.fetchStatus).toBe('idle'));
 expect(dirty).toHaveBeenLastCalledWith(true);
 remote.bodies['s:1']='A later external correction';
 await act(async()=>client.invalidateQueries({queryKey:['source-transcript-page','s',1]}));
 await until(()=>expect(button('Use saved text')).toBeTruthy());
 expect(host.querySelector('textarea')?.value).toBe('Original first page');
 await press('Use saved text');
 expect(host.querySelector('textarea')?.value).toBe('A later external correction');
 expect(remote.writes).toHaveLength(1);
});

it.each(['failed','paused'])('keeps an external edit read before the receipt when its next refresh is %s',async refresh=>{
 await mount();await press('Edit page');await type('Committed correction');
 let release!:()=>void;remote.pending=new Promise<void>(resolve=>{release=resolve;});
 await press('Save page');await until(()=>expect(remote.writes).toHaveLength(1));
 await type('My later unsaved correction');
 remote.bodies['s:1']='Another writer’s newer correction';
 await act(async()=>client.invalidateQueries({queryKey:['source-transcript-page','s',1]}));
 await until(()=>expect(button('Use saved text')).toBeTruthy());
 expect(button('Save page').disabled).toBe(true);
 if(refresh==='failed')remote.failReads=true;
 await act(async()=>{if(refresh==='paused')onlineManager.setOnline(false);release();});
 await until(()=>expect(button('Cancel').disabled).toBe(false));
 const cached=client.getQueryState(['source-transcript-page','s',1]);
 expect(refresh==='paused'?cached?.fetchStatus:cached?.status).toBe(refresh==='paused'?'paused':'error');
 expect(cached?.data).toMatchObject({body:'Another writer’s newer correction'});
 expect(host.querySelector('textarea')?.value).toBe('My later unsaved correction');
 expect(button('Use saved text').disabled).toBe(false);
 expect(button('Save page').disabled).toBe(true);
 expect(dirty).toHaveBeenLastCalledWith(true);
 await press('Use saved text');
 expect(host.querySelector('textarea')?.value).toBe('Another writer’s newer correction');
 expect(dirty).toHaveBeenLastCalledWith(false);
 expect(remote.writes).toHaveLength(1);
});
