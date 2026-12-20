// Supabase's native signed upload capability lasts two hours. Use a separate,
// purpose-bound, short-lived PUT capability served by the existing push edge.
import {driveRef} from './refs.ts';

export type WorkspaceUploadConfig = {baseUrl:string;secret:string};
type UploadTarget = {path:string;expires:string;size:number;mime:string};
type UploadBackend = {
  target(version:string):Promise<unknown>;
  upload(path:string,bytes:Blob,options:{upsert:false;contentType:string}):Promise<void>;
};
const maxBytes = 20*1024*1024;
const mimeTypes = ['application/pdf','image/jpeg','image/png','image/webp','text/plain'];
const encoder = new TextEncoder();
const hex = (bytes:Uint8Array) => Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
async function key(secret:string) {
  if (secret.length<32) throw new Error('Workspace upload signer unavailable');
  return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
const frame = (version:string,deadline:number) => encoder.encode('lemma-drive-upload-v1\n'+version+'\n'+deadline);

export async function mintWorkspaceUpload(config:WorkspaceUploadConfig,version:string,expiry:number) {
  driveRef(version);
  const now = Math.floor(Date.now()/1000);
  const deadline = Math.min(now+60,Math.floor(expiry/1000));
  if (!Number.isSafeInteger(deadline) || deadline<=now) throw new Error('Workspace offer expired');
  const url = new URL('/functions/v1/push',config.baseUrl);
  if (url.protocol!=='https:' || url.username || url.password) throw new Error('Workspace upload endpoint unavailable');
  const signature = hex(new Uint8Array(await crypto.subtle.sign('HMAC',await key(config.secret),frame(version,deadline))));
  url.searchParams.set('driveWorkspaceUpload',version+'.'+deadline+'.'+signature);
  return {url:url.toString(),deadline};
}

function target(value:unknown,deadline:number): UploadTarget | null {
  if (!value || typeof value!=='object') return null;
  const row = value as Partial<UploadTarget>;
  if (typeof row.path!=='string' || !/^staging\/[A-Za-z0-9_-]{8,96}\/[A-Za-z0-9_-]{8,96}\/[A-Za-z0-9_-]{8,96}$/.test(row.path) ||
      typeof row.expires!=='string' || !Number.isFinite(Date.parse(row.expires)) || Date.parse(row.expires)<deadline*1000 ||
      typeof row.size!=='number' || !Number.isSafeInteger(row.size) || row.size<1 || row.size>maxBytes ||
      typeof row.mime!=='string' || !mimeTypes.includes(row.mime) || Date.now()>=deadline*1000) return null;
  return {path:row.path,expires:row.expires,size:row.size,mime:row.mime};
}

export async function acceptWorkspaceUpload(request:Request,secret:string,backend:UploadBackend):Promise<Response> {
  const deny = () => new Response(null,{status:403});
  if (request.method!=='PUT') return new Response(null,{status:405,headers:{Allow:'PUT'}});
  const token = new URL(request.url).searchParams.get('driveWorkspaceUpload') ?? '';
  const match = /^([A-Za-z0-9_-]{8,96})\.([0-9]{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return deny();
  const [,version,seconds,signature] = match;
  const deadline = Number(seconds), now = Math.floor(Date.now()/1000);
  if (!Number.isSafeInteger(deadline) || deadline<=now || deadline>now+60 || secret.length<32) return deny();
  const bytes = Uint8Array.from(signature.match(/../g) ?? [],pair=>parseInt(pair,16));
  if (!await crypto.subtle.verify('HMAC',await key(secret),bytes,frame(version,deadline))) return deny();
  const initial = target(await backend.target(version),deadline);
  if (!initial) return deny();
  if (request.headers.get('content-type')!==initial.mime) return new Response(null,{status:415});
  const declared = request.headers.get('content-length');
  if (declared!==null && Number(declared)!==initial.size) return new Response(null,{status:400});
  // Enforce the offered byte count even on a chunked request. Do not buffer an
  // unbounded body or let a caller choose a path, MIME type, or upsert mode.
  const reader = request.body?.getReader();
  if (!reader) return new Response(null,{status:400});
  const body = new Uint8Array(initial.size);
  let offset = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      if (offset+value.byteLength>body.byteLength || Date.now()>=deadline*1000) {
        await reader.cancel();
        return new Response(null,{status:400});
      }
      body.set(value,offset);
      offset+=value.byteLength;
    }
  } finally { reader.releaseLock(); }
  if (offset!==initial.size) return new Response(null,{status:400});
  const latest = target(await backend.target(version),deadline);
  if (!latest || latest.path!==initial.path || latest.size!==initial.size || latest.mime!==initial.mime) return deny();
  await backend.upload(latest.path,new Blob([body],{type:latest.mime}),{upsert:false,contentType:latest.mime});
  return new Response(null,{status:201});
}
