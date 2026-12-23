import {renderToStaticMarkup} from 'react-dom/server';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {describe,expect,it,vi} from 'vitest';
import {sourceRow} from '../../../src/data/live/helpers';
import type {Source} from '../../../src/data/types';
import {V7SourcesManager} from '../../../src/features/project/SourcesPanel';

vi.mock('../../../src/data/hooks',()=>({
 useAddSource:()=>({}),useUpdateSource:()=>({}),useDeleteSource:()=>({}),
 useSourceTranscriptionStats:()=>({data:[]}),
}));
vi.mock('../../../src/features/project/SourceTranscriptionView',()=>({SourceTranscriptionView:()=>null}));

function storedSource(filename:string,bytes:number|null=4240,storagePath:string|null='owner-fixture/source.pdf'):Source{
 return sourceRow({id:filename,project_id:'path',title:filename,short:filename,filename,
  bytes,storage_path:storagePath,page_count:2,status:'ready',has_text:true,outline:[],created_at:'2026-12-01T00:00:00Z'});
}

function storage(sources:Source[]){
 const client=new QueryClient();
 const host=document.createElement('div');
 host.innerHTML=renderToStaticMarkup(<QueryClientProvider client={client}>
  <V7SourcesManager projectId="path" sources={sources}/>
 </QueryClientProvider>);
 client.clear();
 return host.querySelector('[aria-label="Source storage"]')!;
}

describe('BUG2102 · stored source binaries',()=>{
 it.each(['book.epub','paper.tex','paper.latex','bundle.zip','bundle.tar.gz','chapter.md'])(
  'counts the PDF container for %s from live storage metadata',filename=>{
   const source=storedSource(filename);
   const meter=storage([source]);
   expect(meter.textContent).toContain('1 source · 5 KB of 1 GB');
   expect(meter.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext')).toBe('5 KB of 1 GB');
  });

 it('excludes text-only originals while retaining the legacy PDF fallback',()=>{
  const legacy=storedSource('existing.PDF',1024);
  delete legacy.storagePath;
  const meter=storage([legacy,storedSource('book.epub'),storedSource('notes.tex',9000,null),storedSource('notes.md',8000,null)]);
  expect(meter.textContent).toContain('4 sources · 6 KB of 1 GB');
  expect(meter.textContent).not.toContain('unknown');
 });

 it('keeps missing and invalid native-container sizes explicit',()=>{
  const unknown=[null,-1,Number.NaN,Number.POSITIVE_INFINITY].map((bytes,index)=>storedSource(`unknown-${index}.epub`,bytes));
  const meter=storage([storedSource('known.tex',1024),...unknown,storedSource('text-only.md',9000,null)]);
  expect(meter.textContent).toContain('6 sources · 1 KB of 1 GB · 4 sizes unknown');
  expect(meter.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext')).toBe('At least 1 KB of 1 GB');
 });
});
