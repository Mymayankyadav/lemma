// N303 (Owner): quick captures saved from the app's + menu, for the agent to sort when the user asks.
// Reads list them with short-lived file links; a file can also be opened inline; edit target capture:<id> records the outcome.
import {Buffer} from 'node:buffer';
import type {Context} from '../db.ts';

export const QUICK_CAPTURE_BUCKET='quick-captures';
const UUID=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INLINE_IMAGE_BYTES=4*1024*1024;
const INLINE_TEXT_BYTES=256*1024;
const IMAGE_TYPES=new Set(['image/png','image/jpeg','image/webp','image/gif']);
type CaptureFile={id:string;name:string;mime:string;bytes:number};
type CaptureRow={id:string;body:string;attachments:CaptureFile[]|null;status:string;outcome:string|null;version:number;created_at:string;resolved_at:string|null};
type Bucket={
 createSignedUrl(path:string,seconds:number):PromiseLike<{data:{signedUrl:string}|null;error:unknown}>;
 download(path:string):PromiseLike<{data:Blob|null;error:unknown}>;
};
const bucket=(c:Context)=>(c.db as unknown as {storage:{from(name:string):Bucket}}).storage.from(QUICK_CAPTURE_BUCKET);
const path=(c:Context,fileId:string)=>c.userId+'/'+fileId;

function owner(c:Context){if(!c.userId)throw new Error('Authenticated owner required');}

/** get(what=quick_captures[, status, id, limit]): oldest first, so captures are sorted in the order they were made. */
export async function readQuickCaptures(c:Context,a:{status?:string;id?:string;limit?:number}):Promise<string>{
 owner(c);
 const status=a.status??'open';
 if(!['open','done','dismissed','all'].includes(status))throw new Error('status must be open, done, dismissed or all');
 let query=c.db.from('quick_captures').select('id,body,attachments,status,outcome,version,created_at,resolved_at',{count:'exact'}).eq('user_id',c.userId);
 if(a.id){
  if(!UUID.test(a.id))throw new Error('id must be a quick capture id');
  query=query.eq('id',a.id);
 }else if(status!=='all')query=query.eq('status',status);
 const {data,error,count}=await query.order('created_at',{ascending:true}).limit(Math.min(Math.max(a.limit||10,1),50));
 if(error)throw new Error(error.message);
 const captures=[];
 for(const row of (data||[]) as CaptureRow[]){
  const files=[];
  for(const file of row.attachments||[]){
   const signed=await bucket(c).createSignedUrl(path(c,file.id),900);
   files.push({id:file.id,name:file.name,mime:file.mime,bytes:file.bytes,url:signed.error?null:signed.data?.signedUrl??null,
    open:'get(what=quick_capture_file, id='+row.id+'.'+file.id+')'});
  }
  captures.push({id:row.id,created:row.created_at,status:row.status,version:row.version,text:row.body,files,
   ...(row.outcome?{outcome:row.outcome}:{}),...(row.resolved_at?{resolved:row.resolved_at}:{})});
 }
 return JSON.stringify({captures,total:count??captures.length,
  next:'With the user, make each capture what it should be (task, calendar block, card, Money entry, source or note), then edit target "capture:<id>" set {"status":"done","outcome":"<what it became>"}; "dismissed" keeps nothing; "open" reopens.'});
}

type Content={type:'text';text:string}|{type:'image';data:string;mimeType:string};
/** get(what=quick_capture_file, id=<capture id>.<file id>): an image or text file inline; anything else as a link. */
export async function quickCaptureFile(c:Context,id:unknown):Promise<Content[]>{
 owner(c);
 const [captureId,fileId]=typeof id==='string'?id.split('.'):[];
 if(!captureId||!fileId||!UUID.test(captureId)||!UUID.test(fileId))throw new Error('id must be <capture id>.<file id> from get(what=quick_captures)');
 const {data,error}=await c.db.from('quick_captures').select('attachments').eq('user_id',c.userId).eq('id',captureId).maybeSingle();
 if(error)throw new Error(error.message);
 const file=((data?.attachments||[]) as CaptureFile[]).find(item=>item.id===fileId);
 if(!file)throw new Error('Quick capture file not found');
 const label={type:'text' as const,text:file.name+' ('+file.mime+', '+file.bytes+' bytes)'};
 const inlineImage=IMAGE_TYPES.has(file.mime)&&file.bytes<=INLINE_IMAGE_BYTES;
 const inlineText=(file.mime.startsWith('text/')||['application/json','application/x-tex','application/xml'].includes(file.mime))&&file.bytes<=INLINE_TEXT_BYTES;
 if(inlineImage||inlineText){
  const downloaded=await bucket(c).download(path(c,file.id));
  if(downloaded.error||!downloaded.data)throw new Error('Quick capture file is unavailable');
  const bytes=new Uint8Array(await downloaded.data.arrayBuffer());
  if(inlineImage)return [label,{type:'image',mimeType:file.mime,data:Buffer.from(bytes).toString('base64')}];
  return [label,{type:'text',text:new TextDecoder().decode(bytes)}];
 }
 const signed=await bucket(c).createSignedUrl(path(c,file.id),900);
 if(signed.error||!signed.data)throw new Error('Quick capture file is unavailable');
 return [label,{type:'text',text:'Too large or not an image or text file to show here. Download (15 minutes): '+signed.data.signedUrl}];
}

/** edit target capture:<id> set {status, outcome}: no undo entry; set status open to reopen. */
export async function resolveQuickCapture(c:Context,a:{target:string;set?:Record<string,unknown>;expectedVersion?:number}):Promise<string>{
 owner(c);
 const id=a.target.slice('capture:'.length);
 if(!UUID.test(id))throw new Error('Target must be capture:<id> from get(what=quick_captures)');
 const set=a.set||{};
 const extra=Object.keys(set).filter(key=>key!=='status'&&key!=='outcome');
 if(extra.length)throw new Error('Valid fields: status, outcome');
 const status=set.status??'done';
 if(status!=='open'&&status!=='done'&&status!=='dismissed')throw new Error('status must be done, dismissed or open');
 if(set.outcome!==undefined&&set.outcome!==null&&(typeof set.outcome!=='string'||set.outcome.length>1000))throw new Error('outcome must be text up to 1000 characters');
 const {data,error}=await c.db.rpc('quick_capture_resolve',{p_owner:c.userId,p_id:id,p_status:status,
  p_outcome:typeof set.outcome==='string'?set.outcome:null,p_expected_version:a.expectedVersion??null});
 if(error)throw new Error(error.message);
 return 'quick capture '+id.slice(0,8)+' '+status+(data?.outcome?': '+data.outcome:'')+' (version '+(data?.version??'?')+')';
}
