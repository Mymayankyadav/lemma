// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {pdfDocument} from '../../../supabase/functions/reader-import/pdf';
import {MAX_SOURCE_FILE_BYTES} from '../../../src/pdf/validate';
import {openPages,pageEstimate,pageRange,pickPages} from '../../../src/features/reader/library/pickPages';
import {hasScannedBody} from '../../../src/features/reader/library/pdfScan';

vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({
  default:new URL('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs',import.meta.url).href,
}));

function book(count=300) {
  const kids=Array.from({length:count},(_,i)=>(3+2*i)+' 0 R').join(' ');
  const objects:string[][]=[['<< /Type /Catalog /Pages 2 0 R >>'],['<< /Type /Pages /Count '+count+' /Kids ['+kids+'] >>']];
  for (let index=0;index<count;index++) {
    const body='q 0.3 g 10 10 50 20 re f Q\n';
    objects.push(['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 144] /Resources << >> /Contents '+(4+2*index)+' 0 R >>'],
      ['<< /Length '+body.length+' >>\nstream\n'+body+'endstream']);
  }
  return new File([pdfDocument(objects,1)],'Topology.pdf',{type:'application/pdf'});
}
it('draws 20 selected pages from 300 as a new readable scan at 150 dpi',async()=>{
  const file=book(),step=vi.fn();
  vi.spyOn(file,'arrayBuffer');
  const result=await pickPages(file,12,31,new AbortController().signal,step);
  expect(file.arrayBuffer).not.toHaveBeenCalled();
  expect(result.size).toBeLessThan(MAX_SOURCE_FILE_BYTES);
  expect(result.name).toBe('Topology 12–31.pdf');
  expect(step).toHaveBeenCalledTimes(20);
  expect(step).toHaveBeenLastCalledWith(20);
  expect(await hasScannedBody(result)).toBe(true);
  const task=getDocument({data:new Uint8Array(await result.arrayBuffer())});
  try {
    const reopened=await task.promise;
    expect(reopened.numPages).toBe(20);
    const page=await reopened.getPage(20);
    expect(page.view).toEqual([0,0,72,144]);
    expect((await result.text()).includes('/Width 150 /Height 300')).toBe(true);
  } finally {await task.destroy();}
});
it('stops in the middle with no partial result or further page drawings',async()=>{
  const controller=new AbortController(),saved=vi.fn(),steps:number[]=[];
  const result=pickPages(book(),12,31,controller.signal,count=>{
    steps.push(count);
    if(count===3) controller.abort();
  }).then(saved);
  await expect(result).rejects.toMatchObject({name:'AbortError'});
  expect(saved).not.toHaveBeenCalled();
  expect(steps).toEqual([1,2,3]);
});
it('estimates a contiguous range in either order and rejects a 61st page',async()=>{
  expect(pageRange(31,12,300)).toEqual({start:12,end:31,length:20});
  expect(pageEstimate(20,300,135*1024*1024)).toBe('20 of 300 pages, about 9 MB');
  expect(()=>pageRange(10,70,300)).toThrow('60');
  expect(()=>pageRange(1,31,30)).toThrow('60');
  const signal=new AbortController().signal;
  const pages=await openPages(book(2),signal);
  expect((await pages.thumbnail(1,signal)).type).toBe('image/jpeg');
  pages.close();
  await expect(pages.extract(1,2)).rejects.toMatchObject({name:'AbortError'});
});
