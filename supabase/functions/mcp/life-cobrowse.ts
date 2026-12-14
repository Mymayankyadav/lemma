import type {OwnerCaptureImageV2} from '../../../src/contracts/index.ts';
import {readPrivateCobrowse} from './cobrowse-private.ts';
import {completeCaptureJpeg} from './browser-capture-jpeg.ts';
import {validCobrowseTimestamp,validHandoffTurn,validOwnerCapture} from './browser-cobrowse-wire.ts';
import {lifeCallerArgs,lifeOutcome,lifeRpc,type LifeDatabase} from './life-gateway.ts';
import type {LifeCallResult,OAuthCaller} from './life-profile.ts';
import {isObject,uuid,type JsonObject} from './life-schema.ts';

export const ownerCaptureBucket = 'owner-captures';
export const captureImageLimit = 1024*1024;
const captureSideLimit = 1600;
const capturePageLimit = 50;

type StorageResult<T> = PromiseLike<{data:T | null;error:unknown}>;
export type CaptureStorageRead = {download(path: string): StorageResult<Blob>};
export type CaptureStorageWrite = CaptureStorageRead & {
  upload(path: string,bytes: Uint8Array<ArrayBuffer>,options: {contentType:'image/jpeg';upsert:false}): StorageResult<unknown>;
  remove(paths: string[]): StorageResult<unknown>;
};
type CobrowseDatabase = LifeDatabase & {storage?:{from(bucket: string): CaptureStorageRead}};

export function captureObjectPath(owner: string, id: string): string {
  return owner.toLowerCase()+'/'+id.toLowerCase();
}

export function isCaptureObjectPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length !== 73) return false;
  const [owner,id] = path.split('/');
  return uuid.test(owner) && uuid.test(id) && path === captureObjectPath(owner,id);
}

export function isStoredCobrowseRead(op: unknown): op is 'capture' | 'captures' | 'turn' {
  return op === 'capture' || op === 'captures' || op === 'turn';
}

/** Validate the bounded phone-encoded image before release or storage. */
export function matchesCaptureJpeg(bytes: Uint8Array, image: OwnerCaptureImageV2): boolean {
  const {mime,bytes:declaredBytes,width,height} = image;
  return mime === 'image/jpeg' && bytes.length === declaredBytes && bytes.length <= captureImageLimit &&
    Number.isSafeInteger(width) && Number.isSafeInteger(height) && width >= 1 && height >= 1 &&
    width <= captureSideLimit && height <= captureSideLimit && completeCaptureJpeg(bytes,width,height);
}

function encodeBase64(bytes: Uint8Array): string {
  const pieces: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    pieces.push(String.fromCharCode(...bytes.subarray(offset,offset+16384)));
  }
  return btoa(pieces.join(''));
}

function sameCaptureJson(left: unknown, right: unknown): boolean {
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length &&
    left.every((value,index) => sameCaptureJson(value,right[index]));
  if (isObject(left)) return isObject(right) && Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([key,value]) => Object.hasOwn(right,key) && sameCaptureJson(value,right[key]));
  return Object.is(left,right);
}

export async function readCobrowse(db: CobrowseDatabase, caller: OAuthCaller, key: string, args: JsonObject,
  signal: AbortSignal): Promise<LifeCallResult> {
  const {op,...params} = args;
  if (!isStoredCobrowseRead(op)) throw new Error('Unknown co-browse read');
  const privateResult = await readPrivateCobrowse(db,caller,key,op,params,signal);
  if (privateResult !== null && !('personal' in privateResult)) return privateResult;
  // Only positively identified Personal captures can open Storage. A Personal
  // capture authorized by a live turn must recheck through that same turn.
  const read = async (): Promise<LifeCallResult> => {
    if (privateResult !== null) {
      const confirmed = await readPrivateCobrowse(db,caller,key,op,params,signal);
      if (confirmed !== null && 'personal' in confirmed) return {value:confirmed.personal};
      if (confirmed !== null && 'code' in confirmed) return confirmed;
      return {code:'refused'};
    }
    return lifeOutcome(await lifeRpc(db,'life_cobrowse_read',{
      ...lifeCallerArgs(caller),p_request_key:key,p_op:op,p_args:params,
    },signal));
  };
  const outcome: LifeCallResult = privateResult === null ? await read() : {value:privateResult.personal};
  if ('code' in outcome) return {code:outcome.code};
  signal.throwIfAborted();
  if (op === 'turn') {
    const {turn} = outcome.value;
    if (!validHandoffTurn(turn) || turn.state !== 'claimed' || turn.code !== params.code) {
      throw new Error('Invalid hand-off receipt');
    }
    return {value:{turn,untrusted:true}};
  }
  if (op === 'captures') {
    const {captures,since,has_more} = outcome.value;
    if (!Array.isArray(captures) || captures.length > capturePageLimit ||
        !captures.every(capture => validOwnerCapture(capture) && capture.image === undefined) ||
        (since !== undefined && !validCobrowseTimestamp(since)) || typeof has_more !== 'boolean') {
      throw new Error('Invalid capture list receipt');
    }
    return {value:{captures,...(since !== undefined && {since}),has_more,untrusted:true}};
  }
  const {capture} = outcome.value;
  if (!validOwnerCapture(capture) || typeof params.capture_id !== 'string' ||
      capture.capture_id !== params.capture_id.toLowerCase()) throw new Error('Invalid capture receipt');
  const value = {capture,untrusted:true};
  if (!capture.image) return {value};
  const path = captureObjectPath(caller.owner,capture.capture_id);
  const storage = db.storage?.from(ownerCaptureBucket);
  if (capture.image.blob !== path || capture.image.mime !== 'image/jpeg' || !storage) {
    throw new Error('Invalid capture image reference');
  }
  const {data,error} = await storage.download(path);
  if (error || !data || data.size !== capture.image.bytes || data.size > captureImageLimit) {
    throw new Error('Capture image is unavailable');
  }
  const bytes = new Uint8Array(await data.arrayBuffer());
  signal.throwIfAborted();
  if (!matchesCaptureJpeg(bytes,capture.image)) throw new Error('Invalid capture image');
  const image = {mimeType:'image/jpeg' as const,data:encodeBase64(bytes)};
  // The owner can Stop or revoke the grant while Storage is delivering bytes.
  // Recheck the same audited read key just before releasing the image.
  const confirmed = await read();
  signal.throwIfAborted();
  if ('code' in confirmed) return {code:confirmed.code};
  if (!sameCaptureJson(capture,confirmed.value.capture)) return {code:'refused'};
  return {value,image};
}
