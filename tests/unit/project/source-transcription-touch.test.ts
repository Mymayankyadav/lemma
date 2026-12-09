import {readFileSync} from 'node:fs';
import {act,createElement} from 'react';
import {createRoot} from 'react-dom/client';
import {describe,expect,it,vi} from 'vitest';
import type {Source} from '../../../src/data/types';
import {SourceTranscriptionView} from '../../../src/features/project/SourceTranscriptionView';

const query=vi.hoisted(()=>({failed:false}));
vi.mock('../../../src/data/hooks',()=>({
 useSourcePage:()=>({isLoading:false,isError:query.failed,data:query.failed?null:{
  sourceId:'notes',page:1,body:'Let the cover be finite.',transcribedBy:'claude',confidence:'check',
 }}),
 useSourcePdfUrl:()=>({data:null}),
 useUpdateSourcePage:()=>({isPending:false}),
}));

const source:Source={id:'notes',projectId:'analysis',short:'notes',title:'Compactness notes',filename:'notes.pdf',
 pageCount:2,status:'ready',hasText:true,outline:[],createdAt:'2026-12-01T00:00:00Z'};
const styles=readFileSync('src/features/project/sources-surfaces.css','utf8');
const targetRule=styles.match(/\[data-source-transcription\] button\s*\{([^}]+)\}/)?.[1];

describe.each([false,true])('FIX #510 page-transcription touch targets with v7=%s',v7=>{
 for(const label of ['Retry','Save page','Cancel','Edit page','Mark checked']){
  it(label+' has a minimum 44px width and height',async()=>{
   vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
   query.failed=label==='Retry';
   const host=document.createElement('div');
   document.body.append(host);
   const view=createRoot(host);
   const find=(name:string)=>[...host.querySelectorAll('button')].find(button=>button.textContent?.trim()===name);
   try{
    await act(async()=>view.render(createElement(SourceTranscriptionView,{source,stat:undefined,initiallyOpen:true,v7})));
    if(label==='Save page'||label==='Cancel')await act(async()=>find('Edit page')!.click());
    // jsdom has no layout. Check that the rendered control matches the selector granting the minimum.
    expect(find(label)?.matches('[data-source-transcription] button')).toBe(true);
    expect(targetRule,'button '+label+' must have 44px min-height').toMatch(/min-height:\s*44px\s*;/);
    expect(targetRule,'button '+label+' must have 44px min-width').toMatch(/min-width:\s*44px\s*;/);
   }finally{
    await act(async()=>view.unmount());
    host.remove();
    vi.unstubAllGlobals();
   }
  });
 }
});
