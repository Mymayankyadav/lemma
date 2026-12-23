import type {PDFDocumentProxy} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {pdfDocument} from '../../../../supabase/functions/reader-import/pdf';
import {isPdfFile,MAX_SOURCE_FILE_BYTES} from '../../../pdf/validate';

export const pageLimit=60;
export function pageRange(first:number,last:number,count:number) {
  const start=Math.min(first,last),end=Math.max(first,last);
  if (!Number.isInteger(start)||!Number.isInteger(end)||start<1||end>count||end-start>=pageLimit)
    throw new RangeError('Pick up to 60 pages.');
  return {start,end,length:end-start+1};
}

const megabyte=1024*1024;
export function pageEstimate(length:number,count:number,bytes:number) {
  const size=Math.max(1,Math.round(length*bytes/count/megabyte));
  return length+' of '+count+' pages, about '+size+' MB';
}

/** Only the explicitly chosen local PDF is available here. Read its ranges as
 * requested by the reader, without making a second copy of a large source. */
export async function openPages(file:File,signal:AbortSignal) {
  signal.throwIfAborted();
  if (!file.size||!isPdfFile(file)) throw Error('Pick a PDF.');
  const {getDocument,GlobalWorkerOptions,PDFDataRangeTransport}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  signal.throwIfAborted();
  GlobalWorkerOptions.workerSrc=workerUrl;
  let closed=false;
  class LocalRanges extends PDFDataRangeTransport {
    override requestDataRange(begin:number,end:number) {
      if (closed) return;
      void file.slice(begin,end).arrayBuffer().then(bytes=>{
        if (!closed) this.onDataRange(begin,new Uint8Array(bytes));
      }).catch(close);
    }
    override abort(){closed=true;}
  }
  const range=new LocalRanges(file.size,null,true);
  const task=getDocument({range,disableAutoFetch:true,disableStream:true,useSystemFonts:true});
  function close(){
    signal.removeEventListener('abort',close);
    if (closed) return;
    closed=true;
    void task.destroy().catch(()=>{});
  }
  signal.addEventListener('abort',close,{once:true});
  try {
    const pdf=await task.promise;
    signal.throwIfAborted();
    // Serialize thumbnail drawing too. Page pixels are discarded immediately
    // after each encode, retaining only compressed output bytes.
    let drawing=Promise.resolve();
    return {count:pdf.numPages,close,
      thumbnail(index:number,stop:AbortSignal) {
        const work=drawing.then(async()=>{
          if (closed) throw new DOMException('Closed','AbortError');
          stop.throwIfAborted();
          return (await draw(pdf,index,stop,true)).image;
        });
        drawing=work.then(()=>{},()=>{});
        return work;
      },
      async extract(first:number,last:number,progress?:(completed:number)=>void){
        if (closed) throw new DOMException('Closed','AbortError');
        return extract(file,pdf,first,last,signal,progress);
      }};
  } catch (error) {close();signal.throwIfAborted();throw error;}
}

type Sheet={canvas:HTMLCanvasElement;context:CanvasRenderingContext2D};
type Drawer={create:(width:number,height:number)=>Sheet;destroy:(sheet:Sheet)=>void};
const scale=150/72;
async function draw(pdf:PDFDocumentProxy,index:number,signal:AbortSignal,preview=false) {
  signal.throwIfAborted();
  const page=await pdf.getPage(index);
  // The reader supplies its canvas factory on both the phone and the web.
  const factory=pdf.canvasFactory as Drawer;
  let sheet:Sheet|undefined;
  try {
    signal.throwIfAborted();
    const full=page.getViewport({scale});
    const viewport=preview?page.getViewport({scale:scale*160/Math.max(full.width,full.height)}):full;
    const width=Math.ceil(viewport.width),height=Math.ceil(viewport.height);
    if (!Number.isSafeInteger(width*height)||width<1||height<1||width*height>16_777_216)
      throw Error('This page is too large to draw.');
    sheet=factory.create(width,height);
    const paint=page.render({canvas:sheet.canvas,viewport});
    const cancel=()=>paint.cancel();
    signal.addEventListener('abort',cancel,{once:true});
    try {await paint.promise;} finally {signal.removeEventListener('abort',cancel);}
    signal.throwIfAborted();
    const canvas=sheet.canvas;
    const image=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));
    signal.throwIfAborted();
    if (image?.type!=='image/jpeg'||!image.size) throw Error('The page could not be drawn.');
    return {image,width,height};
  } finally {if (sheet) factory.destroy(sheet);page.cleanup();}
}

async function extract(file:File,pdf:PDFDocumentProxy,first:number,last:number,signal:AbortSignal,progress?:(completed:number)=>void) {
  const {start,end,length}=pageRange(first,last,pdf.numPages);
  const kids=Array.from({length},(_,i)=>(3+3*i)+' 0 R').join(' ');
  const objects:(string|Blob)[][]=[
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Count '+length+' /Kids ['+kids+'] >>'],
  ];
  let bytes=0;
  for (let i=start;i<=end;i++) {
    const {image,width,height}=await draw(pdf,i,signal);
    bytes+=image.size;
    if (bytes>MAX_SOURCE_FILE_BYTES) throw Error('Over 50 MB. Pick fewer pages.');
    const id=objects.length+1;
    const w=(width/scale).toFixed(2),h=(height/scale).toFixed(2);
    const body='q\n'+w+' 0 0 '+h+' 0 0 cm\n/Scan Do\nQ\n';
    objects.push(
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /XObject << /Scan '+(id+2)+' 0 R >> >> /Contents '+(id+1)+' 0 R >>'],
      ['<< /Length '+body.length+' >>\nstream\n'+body+'endstream'],
      ['<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+image.size+' >>\nstream\n',image,'\nendstream'],
    );
    progress?.(i-start+1);
  }
  signal.throwIfAborted();
  const pdfFile=pdfDocument(objects,1);
  if (pdfFile.size>MAX_SOURCE_FILE_BYTES) throw Error('Over 50 MB. Pick fewer pages.');
  return new File([pdfFile],file.name.replace(/\.pdf$/i,'')+' '+start+'–'+end+'.pdf',{type:'application/pdf'});
}

export async function pickPages(file:File,first:number,last:number,signal:AbortSignal,progress?:(completed:number)=>void) {
  const pages=await openPages(file,signal);
  try {return await pages.extract(first,last,progress);} finally {pages.close();}
}
