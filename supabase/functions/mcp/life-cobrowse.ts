import type {OwnerCaptureImageV2} from '../../../src/contracts/index.ts';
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

/** Check the actual frame dimensions and segment boundaries before release or storage. */
export function matchesCaptureJpeg(bytes: Uint8Array, image: OwnerCaptureImageV2): boolean {
  if (image.mime !== 'image/jpeg' || bytes.length !== image.bytes || bytes.length > captureImageLimit ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2;
  let frame = false;
  let scanning = false;
  let seenScan = false;
  let scanData = false;
  while (offset < bytes.length) {
    if (scanning) {
      const nextMarker = bytes.indexOf(0xff,offset);
      if (nextMarker === -1) return false;
      if (nextMarker > offset) scanData = true;
      offset = nextMarker;
    }
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (scanning) {
      if (marker === 0) {
        scanData = true; // FF 00 encodes an FF data byte.
        continue;
      }
      if (!scanData) return false;
      if (marker >= 0xd0 && marker <= 0xd7) {
        scanData = false;
        continue;
      }
      scanning = false;
    }
    if (marker === 0xd9) return frame && seenScan && offset === bytes.length;
    // APP1 holds Exif/XMP. Phone captures are re-encoded without them.
    if (marker < 0xc0 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) ||
        marker === 0xe1 || marker === 0xfe || offset+2 > bytes.length) return false;
    const size = bytes[offset]*256+bytes[offset+1];
    if (size < 2 || offset+size > bytes.length) return false;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4) {
      if (frame || marker > 0xc2 || size < 11 || bytes[offset+2] !== 8) return false;
      const height = bytes[offset+3]*256+bytes[offset+4];
      const width = bytes[offset+5]*256+bytes[offset+6];
      const components = bytes[offset+7];
      if (width < 1 || height < 1 || width > captureSideLimit || height > captureSideLimit ||
          width !== image.width || height !== image.height || size !== 8+3*components) return false;
      frame = true;
    } else if (marker === 0xda) {
      if (!frame || size < 8 || size !== 6+2*bytes[offset+2]) return false;
      scanning = true;
      seenScan = true;
      scanData = false;
    } else if (marker === 0xdc) return false; // DNL can redefine a frame's height.
    offset += size;
  }
  return false;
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
  // This transaction also verifies the live grant or hand-off and records the
  // receipt. Do not touch object storage until the transaction has committed.
  const read = async () => lifeOutcome(await lifeRpc(db,'life_cobrowse_read',{
    ...lifeCallerArgs(caller),p_request_key:key,p_op:op,p_args:params,
  },signal));
  const outcome = await read();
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
