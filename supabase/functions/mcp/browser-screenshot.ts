import {ownerCaptureBucket,completeCaptureJpeg} from './browser-capture-jpeg.ts';
import type {CaptureStorageRead,CaptureStorageWrite} from './life-cobrowse.ts';
import {isObject,uuid} from './life-schema.ts';

const byteLimit = 1_000_000;
const pixelLimit = 1_150_000;
const sideLimit = 1568;
const screenshotId = /^s[1-9][0-9]{0,9}(?![\s\S])/u;
const ref = /^e[1-9][0-9]{0,9}(?![\s\S])/u;

type Mark = {n:number;target_ref:string};
export type ScreenshotPayload = {
  kind:'screenshot';
  page?:{url:string;title:string;tab:string;profile?:'private'|'personal'};
  screenshot:{id:string;width:number;height:number;scale:number;tab:string;url:string;title:string;marks:Mark[]};
  image:{mime:'image/jpeg';bytes:number};
};
type ReadDatabase = {storage?:{from(bucket:string):CaptureStorageRead & Partial<Pick<CaptureStorageWrite,'remove'>>}};
type WriteDatabase = {storage:{from(bucket:string):CaptureStorageWrite}};

function closed(value:unknown, keys:string[]): value is Record<string,unknown> {
  return isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
}
function integer(value:unknown,min:number,max:number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
function text(value:unknown,max:number): value is string {
  return typeof value === 'string' && value.isWellFormed() && !value.includes('\0') && Array.from(value).length <= max;
}
function pageUrl(value:unknown): value is string {
  if (!text(value,2048) || !/^https?:\/\/[^\s\u0000-\u001f\u007f<>\\]+$/u.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password && (url.protocol === 'https:' || url.protocol === 'http:');
  } catch {return false;}
}

export function validScreenshotPayload(value:unknown): value is ScreenshotPayload {
  if (!isObject(value) || !closed(value,value.page===undefined?['kind','screenshot','image']:['kind','screenshot','image','page']) || value.kind !== 'screenshot' ||
      !closed(value.screenshot,['id','width','height','scale','tab','url','title','marks']) ||
      !closed(value.image,['mime','bytes'])) return false;
  const {id,width,height,scale,tab,url,title,marks} = value.screenshot;
  if (value.page!==undefined) {
    const page=value.page;
    if (!isObject(page) || !closed(page,page.profile===undefined?['url','title','tab']:['url','title','tab','profile']) ||
        (page.profile!==undefined && page.profile!=='personal' && page.profile!=='private') ||
        page.tab!==tab || page.url!==url || !text(page.title,500)) return false;
  }
  const {mime,bytes} = value.image;
  if (typeof id !== 'string' || !screenshotId.test(id) || !integer(width,1,sideLimit) ||
      !integer(height,1,sideLimit) || width*height > pixelLimit || typeof scale !== 'number' ||
      !Number.isFinite(scale) || scale <= 0 || scale > 1 || typeof tab !== 'string' ||
      !/^t[1-5](?![\s\S])/u.test(tab) || !pageUrl(url) || !text(title,300) ||
      !Array.isArray(marks) || marks.length > 150 || mime !== 'image/jpeg' || !integer(bytes,4,byteLimit)) return false;
  const seen = new Set<number>();
  return marks.every(mark => {
    if (!closed(mark,['n','target_ref']) || !integer(mark.n,1,2147483647) ||
        typeof mark.target_ref !== 'string' || !ref.test(mark.target_ref) ||
        mark.target_ref !== 'e'+mark.n || seen.has(mark.n)) return false;
    seen.add(mark.n);
    return true;
  });
}

function matchesJpeg(payload:ScreenshotPayload, bytes:Uint8Array): boolean {
  return bytes.length === payload.image.bytes &&
    completeCaptureJpeg(bytes,payload.screenshot.width,payload.screenshot.height);
}

export function decodeScreenshot(payload:unknown, encoded:unknown): Uint8Array<ArrayBuffer> | null {
  if (!validScreenshotPayload(payload) || typeof encoded !== 'string' ||
      encoded.length !== 4*Math.ceil(payload.image.bytes/3) ||
      !/^[A-Za-z0-9+/]+={0,2}(?![\s\S])/u.test(encoded)) return null;
  try {
    const binary = atob(encoded);
    if (btoa(binary) !== encoded || binary.length !== payload.image.bytes) return null;
    const bytes = Uint8Array.from(binary,char => char.charCodeAt(0));
    return matchesJpeg(payload,bytes) ? bytes : null;
  } catch {return null;}
}

export function browserScreenshotPath(owner:string,session:string,command:string,privateTab=false): string | null {
  if (![owner,session,command].every(id => uuid.test(id))) return null;
  return (privateTab?'browser-private/':'browser-screens/')+owner.toLowerCase()+'/'+session.toLowerCase()+'/'+command.toLowerCase()+'.jpg';
}

/** Called only after the queued command's authority and signature have been checked. */
export async function storeBrowserScreenshot(db:WriteDatabase,owner:string,session:string,command:string,
  payload:ScreenshotPayload,encoded:unknown,signal:AbortSignal,privateTab=false): Promise<boolean> {
  const path = browserScreenshotPath(owner,session,command,privateTab);
  const bytes = decodeScreenshot(payload,encoded);
  if (!path || !bytes) return false;
  signal.throwIfAborted();
  const storage = db.storage.from(ownerCaptureBucket);
  const uploaded = await storage.upload(path,bytes,{contentType:'image/jpeg',upsert:false});
  signal.throwIfAborted();
  if (!uploaded.error) return true;
  // Retry of the exact bytes is idempotent; an existing different object is never replaced.
  const {data,error} = await storage.download(path);
  if (error || !data || data.size !== bytes.length) return false;
  const stored = new Uint8Array(await data.arrayBuffer());
  signal.throwIfAborted();
  return stored.every((byte,index) => byte === bytes[index]);
}

/** The caller must authorize release before and after downloading the image. */
export async function readBrowserScreenshot(db:ReadDatabase,owner:string,session:string,command:string,
  payload:unknown,signal:AbortSignal,privateTab=false) {
  const path = browserScreenshotPath(owner,session,command,privateTab);
  if (!path || !validScreenshotPayload(payload) || !db.storage) return null;
  signal.throwIfAborted();
  const storage=db.storage.from(ownerCaptureBucket);
  let response;
  try {
    response=await storage.download(path);
  } finally {
    // A cancelled read must still remove the object. A worker independently
    // sweeps failed uploads, aborted requests and failed Storage deletes.
    if (privateTab && (!storage.remove || (await storage.remove([path])).error)) {
      throw new Error('Private screenshot cleanup unavailable');
    }
  }
  const {data,error}=response;
  if (error || !data || data.size !== payload.image.bytes) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  signal.throwIfAborted();
  if (!matchesJpeg(payload,bytes)) return null;
  const pieces:string[] = [];
  for (let offset=0;offset<bytes.length;offset+=16384) {
    pieces.push(String.fromCharCode(...bytes.subarray(offset,offset+16384)));
  }
  const {id,...metadata} = payload.screenshot;
  return {value:{screenshot:id,...metadata,...(payload.page&&{page:payload.page}),untrusted:true},image:{mimeType:'image/jpeg' as const,data:btoa(pieces.join(''))}};
}
