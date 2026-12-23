import {QuickCaptureError,type QuickCapture,type QuickCaptureDraftFile,type QuickCaptureFile,type QuickCaptureStatus} from './contract';

export const QUICK_CAPTURE_TEXT_LIMIT=4000;
export const QUICK_CAPTURE_FILE_LIMIT=10;
export const QUICK_CAPTURE_FILE_BYTES=25*1024*1024;
export const QUICK_CAPTURE_BUCKET='quick-captures';
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function validateStatusChange(id:string,version:number,operationId:string,dismissed:boolean){
 if(!UUID.test(id)||!UUID.test(operationId)||!Number.isInteger(version)||version<1||version>=2147483647||typeof dismissed!=='boolean')
  throw new QuickCaptureError('invalid','Invalid quick capture change.');
}

export function quickCaptureId():string{
 if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
 const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
 const hex=[...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('');
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}

/** Pure: the reason a draft cannot be saved, or ''. */
export function quickCaptureProblem(body:string,files:readonly {file:Blob;name:string}[]):string{
 if(body.length>QUICK_CAPTURE_TEXT_LIMIT)return 'Keep the text under '+QUICK_CAPTURE_TEXT_LIMIT.toLocaleString('en')+' characters.';
 if(files.length>QUICK_CAPTURE_FILE_LIMIT)return 'Add up to '+QUICK_CAPTURE_FILE_LIMIT+' photos or files.';
 const large=files.find(item=>item.file.size>QUICK_CAPTURE_FILE_BYTES);
 if(large)return large.name+' is larger than 25 MB.';
 if(files.some(item=>item.file.size===0))return 'An empty file cannot be added.';
 if(!body.trim()&&!files.length)return 'Type something or add a photo or file.';
 return '';
}

/** Pure: a file name the drawer can show and the server accepts (1–200 characters, no folders). */
export function quickCaptureName(name:string,mime:string):string{
 const base=name.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f]/g,'').trim()??'';
 if(base)return base.slice(0,200);
 return mime.startsWith('image/')?'Photo':'File';
}

export function validateDraft(input:{id:string;body:string;files:readonly QuickCaptureDraftFile[]}):void{
 if(!UUID.test(input.id))throw new QuickCaptureError('invalid','Invalid quick capture id.');
 const problem=quickCaptureProblem(input.body,input.files);
 if(problem)throw new QuickCaptureError('invalid',problem);
 const ids=new Set(input.files.map(item=>item.id));
 if(ids.size!==input.files.length||input.files.some(item=>!UUID.test(item.id)))throw new QuickCaptureError('invalid','Invalid quick capture file.');
}

const STATUSES:readonly QuickCaptureStatus[]=['open','done','dismissed'];
/** Pure: a database row as a capture, or an error for a malformed one. */
export function quickCaptureFromRow(row:Record<string,unknown>):QuickCapture{
 const files=Array.isArray(row.attachments)?row.attachments:[];
 const attachments:QuickCaptureFile[]=files.flatMap(item=>{
  const file=item as Record<string,unknown>;
  return typeof file?.id==='string'&&typeof file.name==='string'&&typeof file.mime==='string'&&typeof file.bytes==='number'
   ?[{id:file.id,name:file.name,mime:file.mime,bytes:file.bytes}]:[];
 });
 const status=row.status as QuickCaptureStatus;
 if(typeof row.id!=='string'||typeof row.body!=='string'||!STATUSES.includes(status)||typeof row.version!=='number'||typeof row.created_at!=='string')
  throw new QuickCaptureError('unavailable','Lemma returned an unreadable quick capture.');
 return {id:row.id,body:row.body,attachments,status,outcome:typeof row.outcome==='string'?row.outcome:null,
  resolvedAt:typeof row.resolved_at==='string'?row.resolved_at:null,version:row.version,createdAt:row.created_at};
}

/** Pure: "2 photos, 1 file" for a list row. */
export function attachmentSummary(files:readonly {mime:string}[]):string{
 const photos=files.filter(file=>file.mime.startsWith('image/')).length,others=files.length-photos;
 return [photos&&(photos+(photos===1?' photo':' photos')),others&&(others+(others===1?' file':' files'))].filter(Boolean).join(', ');
}
