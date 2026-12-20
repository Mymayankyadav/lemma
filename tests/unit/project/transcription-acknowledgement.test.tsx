import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {expect,it,vi} from 'vitest';
import {SourceTranscriptionView} from '../../../src/features/project/SourceTranscriptionView';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';
import type {Source} from '../../../src/data/types';

const api=vi.hoisted(()=>({getSourcePage:vi.fn(),getSourcePdfUrl:vi.fn(),updateSourcePage:vi.fn()}));
vi.mock('../../../src/data/index',()=>({getApi:()=>api}));
vi.mock('../../../src/features/reader/read/PdfOriginal',()=>({default:()=>null}));

const source:Source={id:'s',projectId:'p',short:'notes',title:'Synthetic notes',filename:'notes.pdf',
  pageCount:1,status:'ready',hasText:true,outline:[],createdAt:'2026-12-01T00:00:00Z'};

it('BUG2106 acknowledges one v8 revision and keeps later draft text while that save finishes',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
  const dirty=vi.fn();
  const page={sourceId:'s',page:1,label:null,body:'First text',transcribedBy:'claude',confidence:'check',version:7};
  const saved={...page,body:'Checked revision',confidence:'high',version:8};
  let finish!:()=>void;
  const pending=new Promise<void>(resolve=>{finish=resolve;});
  api.getSourcePage.mockResolvedValue(page);
  api.getSourcePdfUrl.mockResolvedValue('blob:fixture');
  api.updateSourcePage.mockImplementation(async()=>{
    await pending;
    api.getSourcePage.mockResolvedValue(saved);
    return saved;
  });
  const button=(name:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent?.trim()===name);
  const check=()=>host.querySelector<HTMLInputElement>('input[type=checkbox]')!;
  const field=()=>host.querySelector('textarea')!;
  const type=async(value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),value);
    field().dispatchEvent(new Event('input',{bubbles:true}));
  });
  const until=async(test:()=>void)=>vi.waitFor(async()=>{
    await act(async()=>{await new Promise(r=>setTimeout(r,10));});
    test();
  });
  try{
    await act(async()=>root.render(<QueryClientProvider client={client}><SnackbarProvider>
      <SourceTranscriptionView source={source} stat={{sourceId:'s',transcribed:1,needsCheck:1}}
        initiallyOpen v8={{onManage:vi.fn()}} onDirtyChange={dirty}/>
    </SnackbarProvider></QueryClientProvider>));
    await until(()=>expect(button('Edit page')).toBeDefined());
    await act(async()=>button('Edit page')!.click());
    expect(button('Save page')!.disabled).toBe(true);
    expect(host.querySelector('[aria-label="Original scan"]')).not.toBeNull();
    await act(async()=>check().click());
    expect(button('Save page')!.disabled).toBe(false);
    await type(saved.body);
    expect(check().checked).toBe(false);
    expect(button('Save page')!.disabled).toBe(true);
    await act(async()=>check().click());
    await act(async()=>button('Save page')!.click());
    await until(()=>expect(api.updateSourcePage).toHaveBeenCalledWith('s',1,{body:saved.body,confidence:'high'},{version:7}));
    expect(button('Undo')).toBeDefined();
    expect(button('Open in Study')).toBeDefined();
    await type('Later draft');
    expect(button('Undo')).toBeUndefined();
    expect(button('Open in Study')).toBeUndefined();
    await act(async()=>finish());
    await until(()=>expect(button('Cancel')!.disabled).toBe(false));
    expect(field().value).toBe('Later draft');
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(check().checked).toBe(false);
    expect(button('Save page')!.disabled).toBe(true);
    await act(async()=>check().click());
    expect(button('Save page')!.disabled).toBe(false);
    expect(api.updateSourcePage).toHaveBeenCalledTimes(1);
  }finally{
    finish();
    await act(async()=>root.unmount());
    host.remove();
    client.clear();
    vi.unstubAllGlobals();
  }
});
